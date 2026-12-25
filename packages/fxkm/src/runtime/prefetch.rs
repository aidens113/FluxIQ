//! OS-native hot-set pinning & cold-tail protection:
//! - Windows `FILE_FLAG_RANDOM_ACCESS` open + raw `extern "system"` `PrefetchVirtualMemory`
//!   against `kernel32.dll` (zero extra crate dependencies!)
//! - POSIX `madvise` (`MADV_WILLNEED` / `MADV_RANDOM`)
//! - 4-thread parallel `pread` (`seek_read` / `read_at`) batcher for cold-tail overlap.

use std::fs::{File, OpenOptions};
use std::path::Path;
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::Instant;

use crate::format::{
    SECTION_DICT, SECTION_FACTS_CSR, SECTION_FILTERS, SECTION_LEXICON_CSR, SECTION_RULES,
    SECTION_SUMMARY, SECTION_TAXONOMY,
};
use crate::reader::FxkmFile;

/// Summary of a hot-set virtual memory prefetch pass.
#[derive(Debug, Clone, Default)]
pub struct WarmReport {
    pub bytes_prefetched: u64,
    pub ranges_prefetched: usize,
    pub elapsed_ms: f64,
    pub os_api_used: &'static str,
    pub ok: bool,
}

/// Opens an `.fxkm` file with `FILE_FLAG_RANDOM_ACCESS` on Windows to suppress
/// wasteful sequential read-ahead thrashing on random CSR seeks.
pub fn open_random_access(path: &Path) -> Result<File, std::io::Error> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_FLAG_RANDOM_ACCESS: u32 = 0x1000_0000;
        OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_RANDOM_ACCESS)
            .open(path)
    }
    #[cfg(not(windows))]
    {
        OpenOptions::new().read(true).open(path)
    }
}

/// Prefetches the given `(ptr, len)` virtual memory ranges into RAM using OS advisory calls.
pub fn prefetch_ranges(ranges: &[(*const u8, usize)]) -> (bool, &'static str) {
    if ranges.is_empty() {
        return (true, "noop");
    }
    #[cfg(windows)]
    {
        #[repr(C)]
        struct Win32MemoryRangeEntry {
            virtual_address: *const core::ffi::c_void,
            number_of_bytes: usize,
        }
        extern "system" {
            fn GetCurrentProcess() -> isize;
            fn PrefetchVirtualMemory(
                h_process: isize,
                number_of_entries: usize,
                virtual_addresses: *const Win32MemoryRangeEntry,
                flags: u32,
            ) -> i32;
        }
        let entries: Vec<Win32MemoryRangeEntry> = ranges
            .iter()
            .filter(|&&(_, len)| len > 0)
            .map(|&(ptr, len)| Win32MemoryRangeEntry {
                virtual_address: ptr as *const core::ffi::c_void,
                number_of_bytes: len,
            })
            .collect();
        if entries.is_empty() {
            return (true, "PrefetchVirtualMemory");
        }
        let ok = unsafe {
            PrefetchVirtualMemory(GetCurrentProcess(), entries.len(), entries.as_ptr(), 0)
        };
        (ok != 0, "PrefetchVirtualMemory")
    }
    #[cfg(unix)]
    {
        extern "C" {
            fn madvise(addr: *mut core::ffi::c_void, len: usize, advice: i32) -> i32;
        }
        #[cfg(target_os = "linux")]
        const MADV_WILLNEED: i32 = 3;
        #[cfg(not(target_os = "linux"))]
        const MADV_WILLNEED: i32 = 3;
        let mut all_ok = true;
        for &(ptr, len) in ranges {
            if len > 0 {
                let rc = unsafe { madvise(ptr as *mut core::ffi::c_void, len, MADV_WILLNEED) };
                if rc != 0 {
                    all_ok = false;
                }
            }
        }
        (all_ok, "madvise(MADV_WILLNEED)")
    }
    #[cfg(not(any(windows, unix)))]
    {
        (true, "noop")
    }
}

/// Marks cold-tail slices with `MADV_RANDOM` on POSIX (no-op on Windows since open flag handles it).
pub fn advise_random(base_ptr: *const u8, ranges: &[(usize, usize)]) {
    #[cfg(unix)]
    {
        extern "C" {
            fn madvise(addr: *mut core::ffi::c_void, len: usize, advice: i32) -> i32;
        }
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        const MADV_RANDOM: i32 = 1;
        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        const MADV_RANDOM: i32 = 1;
        for &(off, len) in ranges {
            if len > 0 {
                unsafe {
                    let _ = madvise(base_ptr.add(off) as *mut core::ffi::c_void, len, MADV_RANDOM);
                }
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = (base_ptr, ranges);
    }
}

/// Prefetches the planner hot set for one mapped `.fxkm` file:
/// `[S1].mphf + block_offsets`, `[S6]` rules, `[S7]` taxonomy, `[S10]` filters,
/// and `[S8]` landmark snapshot (skipping full `concept_summary[]` unless `include_all_data` is true).
pub fn warm_hot_sections(file: &FxkmFile, include_all_data: bool) -> WarmReport {
    let t0 = Instant::now();
    let base = file.mmap.as_ptr();
    let mut ranges: Vec<(*const u8, usize)> = Vec::with_capacity(8);
    let mut bytes_prefetched = 0u64;

    if include_all_data {
        let len = file.mmap.len();
        ranges.push((base, len));
        bytes_prefetched = len as u64;
    } else {
        if let Some((s1_off, _s1_len)) = file.section_range(SECTION_DICT) {
            let dict = file.dict();
            for (rel_s, rel_e) in dict.hot_metadata_ranges() {
                if rel_e > rel_s {
                    let len = rel_e - rel_s;
                    ranges.push((unsafe { base.add(s1_off + rel_s) }, len));
                    bytes_prefetched += len as u64;
                }
            }
        }
        for kind in [SECTION_RULES, SECTION_TAXONOMY, SECTION_FILTERS] {
            if let Some((off, len)) = file.section_range(kind) {
                if len > 0 {
                    ranges.push((unsafe { base.add(off) }, len));
                    bytes_prefetched += len as u64;
                }
            }
        }
        // Only warm landmark snapshot trailer from [S8], NOT full concept_summary[].
        if let Some((s8_off, s8_len)) = file.section_range(SECTION_SUMMARY) {
            if s8_len >= 32 {
                let lm_off = crate::format::read_u64(&file.mmap, s8_off + 16) as usize;
                let lm_len = crate::format::read_u64(&file.mmap, s8_off + 24) as usize;
                if lm_off + lm_len <= s8_len && lm_len > 0 {
                    ranges.push((unsafe { base.add(s8_off + lm_off) }, lm_len));
                    bytes_prefetched += lm_len as u64;
                }
            }
        }
        // Advise random access on large CSR cold tails.
        let mut cold = Vec::with_capacity(2);
        if let Some(r) = file.section_range(SECTION_FACTS_CSR) {
            cold.push(r);
        }
        if let Some(r) = file.section_range(SECTION_LEXICON_CSR) {
            cold.push(r);
        }
        advise_random(base, &cold);
    }

    let (ok, api) = prefetch_ranges(&ranges);
    WarmReport {
        bytes_prefetched,
        ranges_prefetched: ranges.len(),
        elapsed_ms: t0.elapsed().as_secs_f64() * 1000.0,
        os_api_used: api,
        ok,
    }
}

/// Request for a single cold-tail positioned read.
pub struct PreadReq {
    pub offset: u64,
    pub len: usize,
}

/// 4-thread parallel positioned-read pool hiding cold NVMe latency via QD overlap.
pub struct ParallelPreadPool {
    file: Arc<File>,
    workers: usize,
}

impl ParallelPreadPool {
    pub fn open(path: &Path, workers: usize) -> Result<Self, std::io::Error> {
        let file = Arc::new(open_random_access(path)?);
        Ok(Self {
            file,
            workers: workers.clamp(1, 8),
        })
    }

    /// Reads multiple `(offset, len)` ranges in parallel using `seek_read` / `read_at`.
    pub fn read_batch(&self, reqs: &[PreadReq]) -> Vec<Result<Vec<u8>, String>> {
        if reqs.is_empty() {
            return Vec::new();
        }
        if reqs.len() == 1 || self.workers == 1 {
            return reqs
                .iter()
                .map(|r| read_at_exact(&self.file, r.offset, r.len))
                .collect();
        }
        let n_threads = self.workers.min(reqs.len());
        let chunk_sz = (reqs.len() + n_threads - 1) / n_threads;
        let (tx, rx) = mpsc::channel();

        thread::scope(|s| {
            for (ci, chunk) in reqs.chunks(chunk_sz).enumerate() {
                let f = Arc::clone(&self.file);
                let tx_c = tx.clone();
                let start = ci * chunk_sz;
                s.spawn(move || {
                    for (li, r) in chunk.iter().enumerate() {
                        let out = read_at_exact(&f, r.offset, r.len);
                        let _ = tx_c.send((start + li, out));
                    }
                });
            }
            drop(tx);
            let mut results: Vec<Option<Result<Vec<u8>, String>>> =
                (0..reqs.len()).map(|_| None).collect();
            for (idx, val) in rx {
                results[idx] = Some(val);
            }
            results
                .into_iter()
                .map(|o| o.unwrap_or_else(|| Err("pread worker dropped result".to_owned())))
                .collect()
        })
    }
}

fn read_at_exact(file: &File, offset: u64, len: usize) -> Result<Vec<u8>, String> {
    let mut buf = vec![0u8; len];
    let mut filled = 0usize;
    while filled < len {
        #[cfg(windows)]
        let n = {
            use std::os::windows::fs::FileExt;
            file.seek_read(&mut buf[filled..], offset + filled as u64)
                .map_err(|e| e.to_string())?
        };
        #[cfg(unix)]
        let n = {
            use std::os::unix::fs::FileExt;
            file.read_at(&mut buf[filled..], offset + filled as u64)
                .map_err(|e| e.to_string())?
        };
        #[cfg(not(any(windows, unix)))]
        let n = {
            let _ = (file, offset);
            0usize
        };
        if n == 0 {
            return Err(format!("Unexpected EOF at offset {}", offset + filled as u64));
        }
        filled += n;
    }
    Ok(buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn parallel_pread_pool_reads_exact_slices() {
        let dir = std::env::temp_dir().join(format!("fxkm-pread-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let p = dir.join("blob.bin");
        let payload: Vec<u8> = (0..4096u32).map(|i| (i % 251) as u8).collect();
        let mut f = File::create(&p).unwrap();
        f.write_all(&payload).unwrap();
        drop(f);

        let pool = ParallelPreadPool::open(&p, 4).unwrap();
        let reqs = vec![
            PreadReq { offset: 0, len: 64 },
            PreadReq { offset: 1000, len: 128 },
            PreadReq { offset: 2500, len: 33 },
            PreadReq { offset: 3900, len: 196 },
        ];
        let res = pool.read_batch(&reqs);
        assert_eq!(res.len(), 4);
        assert_eq!(res[0].as_ref().unwrap().as_slice(), &payload[0..64]);
        assert_eq!(res[1].as_ref().unwrap().as_slice(), &payload[1000..1128]);
        assert_eq!(res[2].as_ref().unwrap().as_slice(), &payload[2500..2533]);
        assert_eq!(res[3].as_ref().unwrap().as_slice(), &payload[3900..4096]);
        drop(pool);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

//! Compact bit-packing, variable-width unsigned integer helpers, and 64-item blocked
//! bitmap offset tables (`BlockedOffsetWriter` / `BlockedOffsetView`) shared by
//! `[S4]`, `[S5]`, and `[S7]` for billion-scale `.fxkm` v2 files.

use std::io::{self, Write};

use crate::format::{put_varint, read_u64, read_varint};

pub const BLOCKED_OFFSET_BLOCK_SIZE: usize = 64;

/// Minimum number of bits needed to represent `max_val` (`0` -> `0` bits).
#[inline]
pub fn bits_needed(max_val: u64) -> u32 {
    if max_val == 0 {
        0
    } else {
        64 - max_val.leading_zeros()
    }
}

/// Minimum number of whole bytes (`1`, `2`, `3`, or `4`) needed to store `0..=max_val`.
#[inline]
pub fn bytes_needed_u32(max_val: u32) -> u8 {
    if max_val <= 0xFF {
        1
    } else if max_val <= 0xFFFF {
        2
    } else if max_val <= 0x00FF_FFFF {
        3
    } else {
        4
    }
}

#[inline]
pub fn write_width_u32(out: &mut Vec<u8>, val: u32, width_bytes: u8) {
    let b = val.to_le_bytes();
    out.extend_from_slice(&b[..width_bytes as usize]);
}

#[inline]
pub fn read_width_u32(buf: &[u8], off: usize, width_bytes: u8) -> u32 {
    match width_bytes {
        1 => buf[off] as u32,
        2 => u16::from_le_bytes([buf[off], buf[off + 1]]) as u32,
        3 => (buf[off] as u32) | ((buf[off + 1] as u32) << 8) | ((buf[off + 2] as u32) << 16),
        _ => u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]]),
    }
}

/// Bit-level writer (LSB-first) keeping `bits` in `0..=7` after every write
/// so any `width <= 56` cannot overflow the 64-bit accumulator.
pub struct BitWriter {
    pub buf: Vec<u8>,
    acc: u64,
    bits: u32,
}

impl BitWriter {
    #[inline]
    pub fn with_capacity(cap: usize) -> Self {
        Self {
            buf: Vec::with_capacity(cap),
            acc: 0,
            bits: 0,
        }
    }

    #[inline]
    pub fn write(&mut self, value: u64, width: u32) {
        if width == 0 {
            return;
        }
        debug_assert!(width <= 56);
        let mask = (1u64 << width) - 1;
        self.acc |= (value & mask) << self.bits;
        self.bits += width;
        while self.bits >= 8 {
            self.buf.push(self.acc as u8);
            self.acc >>= 8;
            self.bits -= 8;
        }
    }

    #[inline]
    pub fn write_varint(&mut self, mut val: u64) {
        while val >= 0x80 {
            self.write((val & 0x7f) | 0x80, 8);
            val >>= 7;
        }
        self.write(val, 8);
    }

    #[inline]
    pub fn finish(&mut self) {
        if self.bits > 0 {
            self.buf.push(self.acc as u8);
            self.acc = 0;
            self.bits = 0;
        }
    }
}

/// Bit-level reader (LSB-first) matching `BitWriter`.
pub struct BitReader<'a> {
    data: &'a [u8],
    byte_pos: usize,
    acc: u64,
    bits: u32,
}

impl<'a> BitReader<'a> {
    #[inline]
    pub fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            byte_pos: 0,
            acc: 0,
            bits: 0,
        }
    }

    #[inline]
    pub fn read(&mut self, width: u32) -> u64 {
        if width == 0 {
            return 0;
        }
        debug_assert!(width <= 56);
        while self.bits < width {
            if self.byte_pos < self.data.len() {
                self.acc |= (self.data[self.byte_pos] as u64) << self.bits;
                self.byte_pos += 1;
            }
            self.bits += 8;
        }
        let mask = (1u64 << width) - 1;
        let val = self.acc & mask;
        self.acc >>= width;
        self.bits -= width;
        val
    }

    #[inline]
    pub fn read_varint(&mut self) -> u64 {
        let mut result = 0u64;
        let mut shift = 0u32;
        loop {
            let b = self.read(8);
            result |= (b & 0x7f) << shift;
            if (b & 0x80) == 0 {
                return result;
            }
            shift += 7;
        }
    }
}

/// Streams a fixed-width packed integer array (`width_bits` in `1..=32`) to a writer.
pub struct PackedU32Stream<W: Write> {
    writer: W,
    width_bits: u32,
    acc: u64,
    bits: u32,
    count: u64,
    bytes_written: u64,
    buf: Vec<u8>,
}

impl<W: Write> PackedU32Stream<W> {
    pub fn new(writer: W, width_bits: u32) -> Self {
        Self {
            writer,
            width_bits: width_bits.max(1).min(32),
            acc: 0,
            bits: 0,
            count: 0,
            bytes_written: 0,
            buf: Vec::with_capacity(64 * 1024),
        }
    }

    #[inline]
    pub fn push(&mut self, value: u32) -> io::Result<()> {
        let mask = if self.width_bits >= 32 {
            u64::from(u32::MAX)
        } else {
            (1u64 << self.width_bits) - 1
        };
        self.acc |= (u64::from(value) & mask) << self.bits;
        self.bits += self.width_bits;
        while self.bits >= 8 {
            self.buf.push(self.acc as u8);
            self.acc >>= 8;
            self.bits -= 8;
        }
        self.count += 1;
        if self.buf.len() >= 64 * 1024 {
            self.writer.write_all(&self.buf)?;
            self.bytes_written += self.buf.len() as u64;
            self.buf.clear();
        }
        Ok(())
    }

    pub fn finish(mut self) -> io::Result<(W, u64)> {
        if self.bits > 0 {
            self.buf.push(self.acc as u8);
        }
        // Pad with 7 zero trailing bytes so unaligned `u64` reads never hit EOF bounds checks.
        self.buf.extend_from_slice(&[0u8; 7]);
        self.writer.write_all(&self.buf)?;
        self.bytes_written += self.buf.len() as u64;
        self.writer.flush()?;
        Ok((self.writer, self.bytes_written))
    }
}

/// O(1) random read from a packed `u32` array padded with 7 trailing zero bytes.
#[inline]
pub fn read_packed_u32(bytes: &[u8], base_off: usize, index: usize, width_bits: u32) -> u32 {
    let w = width_bits.max(1).min(32) as usize;
    let bit_pos = index * w;
    let byte_off = base_off + (bit_pos >> 3);
    let bit_shift = (bit_pos & 7) as u32;
    let word = u64::from_le_bytes([
        bytes[byte_off],
        bytes[byte_off + 1],
        bytes[byte_off + 2],
        bytes[byte_off + 3],
        bytes[byte_off + 4],
        bytes[byte_off + 5],
        bytes[byte_off + 6],
        bytes[byte_off + 7],
    ]);
    let mask = if w >= 32 {
        u64::from(u32::MAX)
    } else {
        (1u64 << w) - 1
    };
    ((word >> bit_shift) & mask) as u32
}

/// Streaming writer for a 64-item blocked bitmap offset table.
///
/// Format:
/// - `offsets`: `[u64; num_blocks + 1]` byte offsets relative to `data`.
/// - `data`: for each non-empty block (`offsets[b] < offsets[b + 1]`):
///   `[bitmap: u64][varint len_0 .. varint len_{k-1}][payload_0 .. payload_{k-1}]`.
/// Empty blocks occupy 0 bytes in `data`.
pub struct BlockedOffsetWriter<W: Write> {
    data_writer: W,
    data_len: u64,
    pub block_offsets: Vec<u64>,
    current_count: usize,
    bitmap: u64,
    lens_buf: Vec<u8>,
    payload_buf: Vec<u8>,
    total_items: u64,
}

impl<W: Write> BlockedOffsetWriter<W> {
    pub fn new(data_writer: W, estimated_items: usize) -> Self {
        let est_blocks = (estimated_items + BLOCKED_OFFSET_BLOCK_SIZE - 1) / BLOCKED_OFFSET_BLOCK_SIZE;
        let mut block_offsets = Vec::with_capacity(est_blocks + 1);
        block_offsets.push(0);
        Self {
            data_writer,
            data_len: 0,
            block_offsets,
            current_count: 0,
            bitmap: 0,
            lens_buf: Vec::with_capacity(128),
            payload_buf: Vec::with_capacity(4096),
            total_items: 0,
        }
    }

    pub fn push_item(&mut self, payload: &[u8]) -> Result<(), String> {
        if !payload.is_empty() {
            self.bitmap |= 1u64 << self.current_count;
            put_varint(&mut self.lens_buf, payload.len() as u64);
            self.payload_buf.extend_from_slice(payload);
        }
        self.current_count += 1;
        self.total_items += 1;
        if self.current_count == BLOCKED_OFFSET_BLOCK_SIZE {
            self.flush_block()?;
        }
        Ok(())
    }

    fn flush_block(&mut self) -> Result<(), String> {
        if self.bitmap != 0 {
            self.data_writer
                .write_all(&self.bitmap.to_le_bytes())
                .map_err(|e| e.to_string())?;
            self.data_writer
                .write_all(&self.lens_buf)
                .map_err(|e| e.to_string())?;
            self.data_writer
                .write_all(&self.payload_buf)
                .map_err(|e| e.to_string())?;
            self.data_len += 8 + self.lens_buf.len() as u64 + self.payload_buf.len() as u64;
            self.bitmap = 0;
            self.lens_buf.clear();
            self.payload_buf.clear();
        }
        self.block_offsets.push(self.data_len);
        self.current_count = 0;
        Ok(())
    }

    pub fn finish(mut self) -> Result<(W, Vec<u64>, u64, u64), String> {
        if self.current_count > 0 {
            self.flush_block()?;
        }
        self.data_writer.flush().map_err(|e| e.to_string())?;
        Ok((self.data_writer, self.block_offsets, self.data_len, self.total_items))
    }
}

/// Zero-copy mmap view over a 64-item blocked bitmap offset table.
pub struct BlockedOffsetView<'a> {
    bytes: &'a [u8],
    count: u32,
    offsets_off: usize,
    data_off: usize,
}

impl<'a> BlockedOffsetView<'a> {
    #[inline]
    pub fn new(bytes: &'a [u8], count: u32, offsets_off: usize, data_off: usize) -> Self {
        Self {
            bytes,
            count,
            offsets_off,
            data_off,
        }
    }

    #[inline]
    pub fn get(&self, id: u32) -> &'a [u8] {
        if id >= self.count {
            return &[];
        }
        let b = (id as usize) >> 6;
        let slot = (id as usize) & 63;
        let bo = read_u64(self.bytes, self.offsets_off + b * 8) as usize;
        let bend = read_u64(self.bytes, self.offsets_off + (b + 1) * 8) as usize;
        if bo == bend {
            return &[];
        }
        let blk = &self.bytes[self.data_off + bo..self.data_off + bend];
        let bitmap = read_u64(blk, 0);
        if ((bitmap >> slot) & 1) == 0 {
            return &[];
        }
        let idx = (bitmap & ((1u64 << slot) - 1)).count_ones() as usize;
        let k = bitmap.count_ones() as usize;
        let mut pos = 8usize;
        let mut start = 0usize;
        let mut target_len = 0usize;
        for i in 0..k {
            let l = read_varint(blk, &mut pos) as usize;
            if i < idx {
                start += l;
            } else if i == idx {
                target_len = l;
            }
        }
        &blk[pos + start..pos + start + target_len]
    }
}

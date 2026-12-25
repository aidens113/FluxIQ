import type { FactTerm } from "@fluxiq/contracts/connections";
import type { JsonValue } from "@fluxiq/contracts/core";

/** Minimal immutable view of a visible node needed by structural analyzers. */
export type StructuralNodeRecord = {
  readonly nodeId: string;
  readonly parentId?: string;
  readonly childIds: readonly string[];
  readonly exposedAttributes: Readonly<Record<string, JsonValue>>;
  readonly actions: readonly string[];
};

/** Callback that emits one reasoner-safe `SymbolicObservation` from `ingest.ts`. */
export type EmitObservationFn = (
  predicate: string,
  args: readonly FactTerm[],
  nodeId?: string
) => void;

const VIEW_ROOT_GRID_ID = "view_root";

const GRID_ROLES = new Set<string>([
  "grid",
  "data_grid",
  "datagrid",
  "matrix",
  "sheet",
  "spreadsheet",
  "treegrid"
]);

const ROW_GROUP_ROLES = new Set<string>([
  "rowgroup",
  "row_group",
  "header_group",
  "body_group",
  "footer_group",
  "grid_header",
  "grid_body",
  "grid_footer"
]);

const HEADER_GROUP_ROLES = new Set<string>(["header_group", "grid_header"]);

const HEADER_ROW_ROLES = new Set<string>(["header_row", "column_header_row"]);

const ROW_ROLES = new Set<string>([
  "row",
  "data_row",
  "grid_row",
  "header_row",
  "column_header_row"
]);

const COLUMN_HEADER_CELL_ROLES = new Set<string>([
  "columnheader",
  "column_header",
  "header_cell",
  "grid_header_cell"
]);

const ROW_HEADER_CELL_ROLES = new Set<string>(["rowheader", "row_header"]);

const DATA_CELL_ROLES = new Set<string>(["cell", "gridcell", "grid_cell", "data_cell"]);

const ROW_INDEX_KEYS = ["rowIndex", "row_index", "rowindex"] as const;
const COL_INDEX_KEYS = ["colIndex", "col_index", "colindex"] as const;
const ROW_SPAN_KEYS = ["rowspan", "rowSpan", "row_span"] as const;
const COL_SPAN_KEYS = ["colspan", "colSpan", "col_span"] as const;
const EXPLICIT_HEADER_KEYS = [
  "header",
  "headerText",
  "header_text",
  "columnHeader",
  "column_header"
] as const;
const HEADER_TEXT_ATTR_KEYS = [
  "header",
  "headerText",
  "header_text",
  "label",
  "text",
  "name",
  "title",
  "value"
] as const;

const INTEGER_STRING_RE = /^\d+$/;

function normalizeText(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

function readAttrByKeys(
  attributes: Readonly<Record<string, JsonValue>>,
  keys: readonly string[]
): JsonValue | undefined {
  for (const key of keys) {
    if (Object.hasOwn(attributes, key)) {
      const value = attributes[key];
      if (value !== undefined) return value;
    }
  }
  return undefined;
}

function parseNonNegativeInt(value: JsonValue | undefined): number | undefined {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (INTEGER_STRING_RE.test(trimmed)) {
      return Number.parseInt(trimmed, 10);
    }
  }
  return undefined;
}

function parsePositiveSpan(value: JsonValue | undefined): number {
  const parsed = parseNonNegativeInt(value);
  return parsed !== undefined && parsed >= 1 ? parsed : 1;
}

/** Reads a node's normalized `role` or `kind` from its reasoner-exposed attributes. */
export function getExposedNodeRole(record: StructuralNodeRecord): string | undefined {
  const raw = readAttrByKeys(record.exposedAttributes, ["role", "kind"]);
  if (typeof raw !== "string") return undefined;
  const normalized = normalizeText(raw);
  return normalized.length > 0 ? normalized : undefined;
}

/** Reads a node's positive integer `rowspan` or `colspan` attribute (defaulting to `1`). */
export function getExposedSpanAttr(
  record: StructuralNodeRecord,
  axis: "row" | "col"
): number {
  const keys = axis === "row" ? ROW_SPAN_KEYS : COL_SPAN_KEYS;
  return parsePositiveSpan(readAttrByKeys(record.exposedAttributes, keys));
}

function hasExplicitGridCellAttr(record: StructuralNodeRecord): boolean {
  const attrs = record.exposedAttributes;
  return (
    readAttrByKeys(attrs, ROW_INDEX_KEYS) !== undefined ||
    readAttrByKeys(attrs, COL_INDEX_KEYS) !== undefined ||
    readAttrByKeys(attrs, ROW_SPAN_KEYS) !== undefined ||
    readAttrByKeys(attrs, COL_SPAN_KEYS) !== undefined ||
    readAttrByKeys(attrs, EXPLICIT_HEADER_KEYS) !== undefined
  );
}

function isColumnHeaderCell(record: StructuralNodeRecord, insideRow: boolean): boolean {
  const role = getExposedNodeRole(record);
  if (role !== undefined && COLUMN_HEADER_CELL_ROLES.has(role)) return true;
  return insideRow && role === "header";
}

function isRowHeaderCell(record: StructuralNodeRecord): boolean {
  const role = getExposedNodeRole(record);
  return role !== undefined && ROW_HEADER_CELL_ROLES.has(role);
}

function isAnyGridCell(record: StructuralNodeRecord, insideRow: boolean): boolean {
  if (isColumnHeaderCell(record, insideRow) || isRowHeaderCell(record)) return true;
  const role = getExposedNodeRole(record);
  if (role !== undefined && DATA_CELL_ROLES.has(role)) return true;
  return insideRow && hasExplicitGridCellAttr(record);
}

/** Returns true when a node carries a row role or holds grid cell children. */
export function isGridRowRecord(
  record: StructuralNodeRecord,
  recordsById: ReadonlyMap<string, StructuralNodeRecord>
): boolean {
  const role = getExposedNodeRole(record);
  if (role !== undefined && ROW_ROLES.has(role)) return true;
  if (record.childIds.length === 0) return false;
  if (role !== undefined && (GRID_ROLES.has(role) || ROW_GROUP_ROLES.has(role))) return false;
  for (const childId of record.childIds) {
    const child = recordsById.get(childId);
    if (child !== undefined && isAnyGridCell(child, false)) return true;
  }
  return false;
}

/** Returns true when a row node represents a column-header row rather than a data row. */
export function isGridHeaderRowRecord(
  record: StructuralNodeRecord,
  recordsById: ReadonlyMap<string, StructuralNodeRecord>,
  inHeaderSection = false
): boolean {
  if (inHeaderSection) return true;
  const role = getExposedNodeRole(record);
  if (role !== undefined && HEADER_ROW_ROLES.has(role)) return true;
  if (record.childIds.length === 0) return false;
  if (!isGridRowRecord(record, recordsById)) return false;

  let sawCell = false;
  for (const childId of record.childIds) {
    const child = recordsById.get(childId);
    if (child === undefined) continue;
    sawCell = true;
    if (!isColumnHeaderCell(child, true)) return false;
  }
  return sawCell;
}

/** Returns true when a node is a grid row whose direct children are grid cells (columns of one row). */
export function isGridDataRowWithCells(
  record: StructuralNodeRecord,
  recordsById: ReadonlyMap<string, StructuralNodeRecord>
): boolean {
  if (record.childIds.length === 0) return false;
  if (!isGridRowRecord(record, recordsById)) return false;
  for (const childId of record.childIds) {
    const child = recordsById.get(childId);
    if (child !== undefined && isAnyGridCell(child, true)) return true;
  }
  return false;
}

type CollectedRow = {
  readonly record: StructuralNodeRecord;
  readonly rowIdx: number;
  readonly originalOrder: number;
  readonly isHeaderRow: boolean;
};

type HeaderEntry = {
  readonly headerNodeId: string;
  readonly normalizedText: string;
};

type OccupancySlot = {
  readonly cellNodeId: string;
  readonly originRowIdx: number;
  readonly originColIdx: number;
  readonly isHeaderCell: boolean;
  readonly headerText: string;
};

function readDirectNodeText(record: StructuralNodeRecord): string | undefined {
  const value = readAttrByKeys(record.exposedAttributes, HEADER_TEXT_ATTR_KEYS);
  if (typeof value === "string") {
    const normalized = normalizeText(value);
    if (normalized.length > 0) return normalized;
  }
  return undefined;
}

function extractNormalizedHeaderText(
  record: StructuralNodeRecord,
  recordsById: ReadonlyMap<string, StructuralNodeRecord>
): string {
  const direct = readDirectNodeText(record);
  if (direct !== undefined) return direct;

  const fragments: string[] = [];
  const stack: string[] = [];
  for (let i = record.childIds.length - 1; i >= 0; i -= 1) {
    stack.push(record.childIds[i]!);
  }
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    const current = recordsById.get(currentId);
    if (current === undefined) continue;
    const text = readDirectNodeText(current);
    if (text !== undefined) {
      fragments.push(text);
    }
    for (let i = current.childIds.length - 1; i >= 0; i -= 1) {
      stack.push(current.childIds[i]!);
    }
  }
  return normalizeText(fragments.join(" "));
}

function readExplicitHeaderAttr(record: StructuralNodeRecord): string | undefined {
  const value = readAttrByKeys(record.exposedAttributes, EXPLICIT_HEADER_KEYS);
  if (typeof value !== "string") return undefined;
  const normalized = normalizeText(value);
  return normalized.length > 0 ? normalized : undefined;
}

function collectRowsFromChildren(
  childIds: readonly string[],
  recordsById: ReadonlyMap<string, StructuralNodeRecord>
): CollectedRow[] {
  const rawRows: Array<{
    readonly record: StructuralNodeRecord;
    readonly inHeaderSection: boolean;
  }> = [];

  function visitContainer(ids: readonly string[], inHeaderSection: boolean): void {
    for (const childId of ids) {
      const child = recordsById.get(childId);
      if (child === undefined) continue;
      const role = getExposedNodeRole(child);
      if (role !== undefined && ROW_GROUP_ROLES.has(role)) {
        visitContainer(child.childIds, inHeaderSection || HEADER_GROUP_ROLES.has(role));
        continue;
      }
      if (role !== undefined && GRID_ROLES.has(role)) {
        // Nested grid is processed independently as its own grid root.
        continue;
      }
      if (isGridRowRecord(child, recordsById)) {
        rawRows.push({ record: child, inHeaderSection });
      }
    }
  }

  visitContainer(childIds, false);

  let nextRowIdx = 0;
  const collected: CollectedRow[] = rawRows.map((entry, originalOrder) => {
    const explicitRowIdx = parseNonNegativeInt(
      readAttrByKeys(entry.record.exposedAttributes, ROW_INDEX_KEYS)
    );
    const rowIdx = explicitRowIdx !== undefined ? explicitRowIdx : nextRowIdx;
    nextRowIdx = Math.max(nextRowIdx + 1, rowIdx + 1);
    return {
      record: entry.record,
      rowIdx,
      originalOrder,
      isHeaderRow: isGridHeaderRowRecord(entry.record, recordsById, entry.inHeaderSection)
    };
  });

  collected.sort((left, right) => {
    if (left.rowIdx !== right.rowIdx) return left.rowIdx - right.rowIdx;
    return left.originalOrder - right.originalOrder;
  });

  return collected;
}

function hasDirectGridIndicator(
  childIds: readonly string[],
  recordsById: ReadonlyMap<string, StructuralNodeRecord>
): boolean {
  for (const childId of childIds) {
    const child = recordsById.get(childId);
    if (child === undefined) continue;
    const role = getExposedNodeRole(child);
    if (role !== undefined && (ROW_GROUP_ROLES.has(role) || ROW_ROLES.has(role))) return true;
    if (isGridRowRecord(child, recordsById)) return true;
  }
  return false;
}

function analyzeSingleGrid(
  gridId: string,
  childIds: readonly string[],
  recordsById: ReadonlyMap<string, StructuralNodeRecord>,
  emitObservation: EmitObservationFn
): void {
  const rows = collectRowsFromChildren(childIds, recordsById);
  if (rows.length === 0) return;

  const rowNodeIdByIndex = new Map<number, string>();
  const rowIndexEmitted = new Set<string>();
  for (const row of rows) {
    if (!rowNodeIdByIndex.has(row.rowIdx)) {
      rowNodeIdByIndex.set(row.rowIdx, row.record.nodeId);
    }
    if (!rowIndexEmitted.has(row.record.nodeId)) {
      rowIndexEmitted.add(row.record.nodeId);
      emitObservation(
        "grid_row_index",
        [
          { kind: "nodeId", nodeId: row.record.nodeId },
          { kind: "literal", value: String(row.rowIdx) }
        ],
        row.record.nodeId
      );
    }
  }

  const occupancy = new Map<number, Map<number, OccupancySlot>>();
  const headersByCol = new Map<number, HeaderEntry[]>();
  const emittedGridHeaders = new Set<string>();
  const emittedGridCells = new Set<string>();
  const emittedCellHeaders = new Set<string>();
  const emittedCellRowIdx = new Set<string>();
  const emittedCellColIdx = new Set<string>();

  function getSlot(r: number, c: number): OccupancySlot | undefined {
    return occupancy.get(r)?.get(c);
  }

  function setSlot(r: number, c: number, slot: OccupancySlot): void {
    let rowMap = occupancy.get(r);
    if (rowMap === undefined) {
      rowMap = new Map<number, OccupancySlot>();
      occupancy.set(r, rowMap);
    }
    rowMap.set(c, slot);
  }

  function emitGridCellOnce(rowId: string, colIdx: number, cellNodeId: string): void {
    const key = `${rowId}:${String(colIdx)}:${cellNodeId}`;
    if (emittedGridCells.has(key)) return;
    emittedGridCells.add(key);
    emitObservation(
      "grid_cell",
      [
        { kind: "nodeId", nodeId: rowId },
        { kind: "literal", value: String(colIdx) },
        { kind: "nodeId", nodeId: cellNodeId }
      ],
      cellNodeId
    );
  }

  function emitCellHeaderOnce(cellNodeId: string, normalizedText: string): void {
    if (normalizedText.length === 0) return;
    const key = `${cellNodeId}:${normalizedText}`;
    if (emittedCellHeaders.has(key)) return;
    emittedCellHeaders.add(key);
    emitObservation(
      "cell_header",
      [
        { kind: "nodeId", nodeId: cellNodeId },
        { kind: "literal", value: normalizedText }
      ],
      cellNodeId
    );
  }

  function emitGridHeaderOnce(colIdx: number, headerNodeId: string): void {
    const key = `${gridId}:${String(colIdx)}:${headerNodeId}`;
    if (emittedGridHeaders.has(key)) return;
    emittedGridHeaders.add(key);
    emitObservation(
      "grid_header_cell",
      [
        { kind: "nodeId", nodeId: gridId },
        { kind: "literal", value: String(colIdx) },
        { kind: "nodeId", nodeId: headerNodeId }
      ],
      headerNodeId
    );
  }

  function emitCellCoordsOnce(cellNodeId: string, rowIdx: number, colIdx: number): void {
    if (!emittedCellRowIdx.has(cellNodeId)) {
      emittedCellRowIdx.add(cellNodeId);
      emitObservation(
        "grid_row_index",
        [
          { kind: "nodeId", nodeId: cellNodeId },
          { kind: "literal", value: String(rowIdx) }
        ],
        cellNodeId
      );
    }
    const colKey = `${cellNodeId}:${String(colIdx)}`;
    if (!emittedCellColIdx.has(colKey)) {
      emittedCellColIdx.add(colKey);
      emitObservation(
        "grid_col_index",
        [
          { kind: "nodeId", nodeId: cellNodeId },
          { kind: "literal", value: String(colIdx) }
        ],
        cellNodeId
      );
    }
  }

  // First pass: place every cell in the rowspan/colspan occupancy matrix in row order.
  const placedCells: Array<{
    readonly cellRecord: StructuralNodeRecord;
    readonly rowIdx: number;
    readonly startCol: number;
    readonly colSpan: number;
    readonly isHeaderRow: boolean;
  }> = [];

  for (const row of rows) {
    let cursorCol = 0;
    const cellRecords: StructuralNodeRecord[] = [];
    for (const childId of row.record.childIds) {
      const child = recordsById.get(childId);
      if (child !== undefined) {
        cellRecords.push(child);
      }
    }

    for (const cellRecord of cellRecords) {
      const explicitColIdx = parseNonNegativeInt(
        readAttrByKeys(cellRecord.exposedAttributes, COL_INDEX_KEYS)
      );
      let startCol: number;
      if (explicitColIdx !== undefined) {
        startCol = explicitColIdx;
      } else {
        while (getSlot(row.rowIdx, cursorCol) !== undefined) {
          cursorCol += 1;
        }
        startCol = cursorCol;
      }

      const rowSpan = getExposedSpanAttr(cellRecord, "row");
      const colSpan = getExposedSpanAttr(cellRecord, "col");
      const headerCell = row.isHeaderRow || isColumnHeaderCell(cellRecord, true);
      const headerText = headerCell ? extractNormalizedHeaderText(cellRecord, recordsById) : "";

      const slot: OccupancySlot = {
        cellNodeId: cellRecord.nodeId,
        originRowIdx: row.rowIdx,
        originColIdx: startCol,
        isHeaderCell: headerCell,
        headerText
      };

      for (let dr = 0; dr < rowSpan; dr += 1) {
        const targetRowIdx = row.rowIdx + dr;
        const targetRowId = rowNodeIdByIndex.get(targetRowIdx);
        for (let dc = 0; dc < colSpan; dc += 1) {
          const targetColIdx = startCol + dc;
          if (explicitColIdx !== undefined || getSlot(targetRowIdx, targetColIdx) === undefined) {
            setSlot(targetRowIdx, targetColIdx, slot);
          }
          if (targetRowId !== undefined) {
            emitGridCellOnce(targetRowId, targetColIdx, cellRecord.nodeId);
          }
        }
      }

      for (let dc = 0; dc < colSpan; dc += 1) {
        const colIdx = startCol + dc;
        emitCellCoordsOnce(cellRecord.nodeId, row.rowIdx, colIdx);
        if (row.isHeaderRow) {
          emitGridHeaderOnce(colIdx, cellRecord.nodeId);
          let colHeaders = headersByCol.get(colIdx);
          if (colHeaders === undefined) {
            colHeaders = [];
            headersByCol.set(colIdx, colHeaders);
          }
          if (!colHeaders.some((entry) => entry.headerNodeId === cellRecord.nodeId)) {
            colHeaders.push({ headerNodeId: cellRecord.nodeId, normalizedText: headerText });
          }
        }
      }

      placedCells.push({
        cellRecord,
        rowIdx: row.rowIdx,
        startCol,
        colSpan,
        isHeaderRow: row.isHeaderRow
      });

      cursorCol = Math.max(cursorCol, startCol + colSpan);
    }
  }

  // Second pass: resolve cell_header links after all header rows have populated headersByCol.
  for (const placed of placedCells) {
    if (placed.isHeaderRow) continue;
    const explicitHeader = readExplicitHeaderAttr(placed.cellRecord);
    if (explicitHeader !== undefined) {
      emitCellHeaderOnce(placed.cellRecord.nodeId, explicitHeader);
    }
    for (let dc = 0; dc < placed.colSpan; dc += 1) {
      const colHeaders = headersByCol.get(placed.startCol + dc);
      if (colHeaders === undefined) continue;
      for (const header of colHeaders) {
        emitCellHeaderOnce(placed.cellRecord.nodeId, header.normalizedText);
      }
    }
  }
}

/**
 * Detects domain-neutral grid structures across visible nodes, resolves `rowspan` and `colspan`
 * occupancy matrices, and emits `grid_row_index`, `grid_col_index`, `grid_header_cell`,
 * `grid_cell`, and `cell_header` observations.
 */
export function emitGridStructure(input: {
  readonly rootNodeIds: readonly string[];
  readonly visibleRecords: readonly StructuralNodeRecord[];
  readonly recordsById: ReadonlyMap<string, StructuralNodeRecord>;
  readonly emitObservation: EmitObservationFn;
}): void {
  const { rootNodeIds, visibleRecords, recordsById, emitObservation } = input;
  const processedRowIds = new Set<string>();

  if (hasDirectGridIndicator(rootNodeIds, recordsById)) {
    const rootRows = collectRowsFromChildren(rootNodeIds, recordsById);
    if (rootRows.length > 0) {
      analyzeSingleGrid(VIEW_ROOT_GRID_ID, rootNodeIds, recordsById, emitObservation);
      for (const row of rootRows) processedRowIds.add(row.record.nodeId);
    }
  }

  for (const record of visibleRecords) {
    if (record.childIds.length === 0) continue;
    const role = getExposedNodeRole(record);
    if (role !== undefined && ROW_GROUP_ROLES.has(role)) continue;
    if (processedRowIds.has(record.nodeId)) continue;
    if (isGridRowRecord(record, recordsById)) continue;

    const isExplicitGrid = role !== undefined && GRID_ROLES.has(role);
    if (!isExplicitGrid && !hasDirectGridIndicator(record.childIds, recordsById)) {
      continue;
    }

    const rows = collectRowsFromChildren(record.childIds, recordsById);
    if (rows.length === 0) continue;
    analyzeSingleGrid(record.nodeId, record.childIds, recordsById, emitObservation);
    for (const row of rows) processedRowIds.add(row.record.nodeId);
  }
}

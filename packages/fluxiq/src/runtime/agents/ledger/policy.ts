/** A program binds its receipt vocabulary without coupling the ledger to a task schema. */
export type ModelReceiptPolicy = {
  isTaskKind(value: unknown): value is string;
  isStage(value: unknown): value is string;
};

export type ModelRunLedgerPolicy = ModelReceiptPolicy & {
  defaultCostCeilingUsd: number;
  /** A count of provider calls that ends a run. Absent, there is none: the run's money and tokens end it. */
  maxCallsPerRun?: number;
};

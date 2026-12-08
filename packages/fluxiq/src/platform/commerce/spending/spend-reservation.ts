/** The allowance held for one model call in flight. */
export type SpendReservation = {
  reservationId: string;
  workspaceId: string;
  month: string;
  keyId: string;
  scopes: Array<{ kind: "team" | "person" | "unteamed"; id: string }>;
  estimatedMicro: number;
  atMs: number;
};

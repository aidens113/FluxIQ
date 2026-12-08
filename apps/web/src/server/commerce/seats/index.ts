// Seats (interface S1): how many people an account's organisation workspaces
// may hold and hold now, and whether it may hold organisations at all.
export { getSeatAllowance } from "./get-seat-allowance";
export { organisationEntitled } from "./organisation-entitled";
export { seatAllowance } from "./seat-allowance";
export type { SeatAllowance, SeatAllowanceDeps } from "./types";

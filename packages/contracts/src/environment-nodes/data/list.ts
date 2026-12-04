/** Which list a read read, and which part of it. */
export type EnvironmentDataList = {
  /** The same for the same list every time, and made from what the list is: never from a ref, a call or its rows. Opaque, and never shown. */
  key: string;
  /** Where in the list this part is, as `name=value` (`part=3`, `offset=40`), when the client can tell. */
  place?: string;
};

"use client";

import { RouteErrorSurface } from "./RouteErrorSurface";

export default function RootError(props: { error: Error & { digest?: string }; reset(): void }) {
  return <RouteErrorSurface {...props} title="This page could not be loaded" description="Something went wrong while loading it. Try again, or go back to the overview." />;
}

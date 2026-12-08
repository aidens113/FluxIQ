/**
 * The Pebble sink's configuration (acme/pebble-config.json): its directory
 * on 14000 and management on 15000 (edge network only, never published), its
 * own TLS certificate from the image, and the challenges checked on the
 * site's real ports, 80 and 443, as Let's Encrypt checks them.
 */
export function renderPebbleConfig(): string {
  return `${JSON.stringify({
    pebble: {
      listenAddress: "0.0.0.0:14000",
      managementListenAddress: "0.0.0.0:15000",
      certificate: "/test/certs/localhost/cert.pem",
      privateKey: "/test/certs/localhost/key.pem",
      httpPort: 80,
      tlsPort: 443,
      ocspResponderURL: "",
      externalAccountBindingRequired: false
    }
  }, null, 2)}\n`;
}

import type { NextConfig } from "next";

const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // No other site may show these pages in a frame (clickjacking of the password page).
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // "Vị trí của tôi" and the heading cone need the position and the motion sensors; nothing needs the rest.
  { key: "Permissions-Policy", value: "geolocation=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self), camera=(), microphone=(), payment=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // next/image is not used: this turns its public endpoint /_next/image off.
  images: { unoptimized: true },
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  // Old tool addresses (links already shared) → the short ones.
  async redirects() {
    return [
      { source: "/bo-tach-dwg", destination: "/boc-tach", permanent: true },
      { source: "/kiem-tra-gdb", destination: "/kiem-tra", permanent: true },
    ];
  },
  turbopack: {
    resolveAlias: {
      // libredwg-web's WASM glue has a Node-only `await import("module")` branch; give the
      // browser/worker bundle a stub so it resolves (see src/shims/node-module.ts).
      module: { browser: "./src/shims/node-module.ts" },
    },
  },
};

export default nextConfig;

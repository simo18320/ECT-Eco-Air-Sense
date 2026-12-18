import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    // Identifies this build in the browser and on the server, so an open
    // page can tell when a newer deployment has replaced it (see
    // AppVersionWatcher). "dev" outside Vercel disables the check.
    NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_DEPLOYMENT_ID || "dev",
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "nprvpiwvkdwywktfjixo.supabase.co",
        pathname: "/storage/v1/object/**",
      },
    ],
  },
  experimental: {
    serverActions: {
      // AirCare exports and GA plan images can run several MB; matches the
      // per-action MAX_FILE_SIZE checks in the import and GA plan upload actions.
      bodySizeLimit: "30mb",
    },
  },
};

export default nextConfig;

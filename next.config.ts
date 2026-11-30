import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // "Gatilhos" virou "Posts e Reels" (/fluxos) e a vitrine virou "Modelos".
  async redirects() {
    return [
      { source: "/gatilhos", destination: "/fluxos", permanent: false },
      { source: "/gatilhos/novo", destination: "/modelos", permanent: false },
      { source: "/gatilhos/:id", destination: "/fluxos/:id", permanent: false },
    ];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

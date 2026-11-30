import type { NextConfig } from "next";

/** Cabeçalhos de proteção em todas as respostas. */
const SECURITY_HEADERS = [
  // Ninguém pode colocar o painel dentro de um iframe (contra clickjacking).
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // O endereço das páginas (inclusive chaves em URL) nunca vaza para outros sites.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Rotas de API e do painel nunca ficam em cache de terceiros nem em buscadores.
      {
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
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

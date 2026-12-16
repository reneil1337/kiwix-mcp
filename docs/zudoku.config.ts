import type { ZudokuConfig } from "zudoku";

const config: ZudokuConfig = {
  site: {
    title: "kiwix-mcp",
  },
  metadata: {
    title: "kiwix-mcp Documentation",
    description:
      "Lightweight MCP bridge making a kiwix-serve offline ZIM library searchable and readable by any MCP-capable agent harness.",
    keywords: [
      "kiwix",
      "kiwix-serve",
      "mcp",
      "model-context-protocol",
      "zim",
      "offline",
      "search",
      "rerank",
    ],
  },
  search: {
    type: "pagefind",
  },
  syntaxHighlighting: {
    languages: [
      "bash",
      "shell",
      "dotenv",
      "json",
      "yaml",
      "typescript",
      "javascript",
      "markdown",
      "dockerfile",
      "xml",
    ],
  },
  docs: {
    files: "/pages/**/*.{md,mdx}",
  },
  redirects: [
    { from: "/", to: "/introduction" },
  ],
  apis: [
    {
      type: "file",
      input: "./apis/openapi.yaml",
      path: "/api",
    },
  ],
  navigation: [
    {
      type: "category",
      label: "Documentation",
      icon: "book-open",
      items: [
        { type: "section", label: "Getting Started" },
        "introduction",
        "quickstart",
        "configuration",
        { type: "section", label: "MCP Tools" },
        {
          type: "category",
          label: "Tools Reference",
          icon: "wrench",
          items: [
            "tools/overview",
            "tools/kiwix-books",
            "tools/kiwix-search",
            "tools/kiwix-read",
            "tools/kiwix-suggest",
          ],
        },
        { type: "section", label: "Guides" },
        "guides/shelves",
        "guides/reranking",
        "guides/transports",
        "guides/deployment",
        "guides/agent-skill",
        { type: "section", label: "Development" },
        "development/architecture",
      ],
    },
    {
      type: "link",
      to: "/api",
      label: "HTTP API",
      icon: "code",
    },
    {
      type: "link",
      to: "https://github.com/reneil1337/kiwix-mcp",
      label: "GitHub",
      icon: "external-link",
      target: "_blank",
    },
  ],
};

export default config;

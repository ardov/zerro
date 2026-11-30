/// <reference types="vite-plugin-pwa/client" />
/// <reference types="vite/client" />

declare module 'virtual:zerro-mcp' {
  const loadMcp:
    (() => Promise<{ default: import('react').ComponentType }>) | null
  export default loadMcp
}

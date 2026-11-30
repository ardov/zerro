import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

const entry = '/src/1-app/mcp/AgentTools.tsx'
const guide = 'agent-guide.md'
const id = 'virtual:zerro-mcp'

/** One build boundary for the lazy runtime, discovery link and offline guide. */
export function browserMcp(): Plugin {
  let enabled = false
  let guidePath: string
  return {
    name: 'zerro-browser-mcp',
    configResolved(config) {
      enabled =
        process.env.ZERRO_MCP !== '0' &&
        existsSync(resolve(config.root, '.' + entry))
      guidePath = resolve(config.root, 'src/1-app/mcp', guide)
    },
    resolveId(source) {
      if (source === id) return '\0' + id
    },
    load(source) {
      if (source === '\0' + id)
        return enabled
          ? `export default () => import('${entry}')`
          : 'export default null'
    },
    transformIndexHtml(_html, { path }) {
      if (enabled && path !== '/404.html')
        return [
          {
            tag: 'link',
            attrs: {
              rel: 'help',
              type: 'text/markdown',
              href: '/' + guide,
              title:
                'Browser tools for AI assistants: window.zerroAgent and WebMCP',
            },
          },
        ]
    },
    configureServer(server) {
      if (enabled)
        server.middlewares.use((request, response, next) => {
          if (
            (request.method !== 'GET' && request.method !== 'HEAD') ||
            request.url?.split('?')[0] !== '/' + guide
          )
            return next()
          response.setHeader('Content-Type', 'text/markdown; charset=utf-8')
          response.end(readFileSync(guidePath))
        })
    },
    generateBundle() {
      if (enabled)
        this.emitFile({
          type: 'asset',
          fileName: guide,
          source: readFileSync(guidePath),
        })
    },
  }
}

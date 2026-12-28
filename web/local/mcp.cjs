#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')

;(async () => {
  const configFile = process.env.MIND_MAP_MCP_CONFIG || process.argv[2]
  if (!configFile) {
    console.error('MIND_MAP_MCP_CONFIG must point to a JSON configuration file')
    process.exitCode = 2
    return
  }
  const { McpService, McpError, tools } = await import('./mcp.ts')
  let service
  try {
    const config = JSON.parse(fs.readFileSync(path.resolve(configFile), 'utf8').replace(/^\uFEFF/, ''))
    service = new McpService(config)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  }

  if (service) {
    const output = value => process.stdout.write(JSON.stringify(value) + '\n')
    const errorResult = (id, error) => {
      const detail = error instanceof McpError
        ? { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) }
        : { code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : String(error) }
      output({ jsonrpc: '2.0', id, error: { code: -32000, message: detail.message, data: detail } })
    }
    const handle = message => {
      if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return
      if (message.method === 'notifications/initialized' || message.method === 'notifications/cancelled') return
      try {
        if (message.method === 'initialize') {
          output({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mind-map-smm', version: '0.1.0' } } })
        } else if (message.method === 'ping') {
          output({ jsonrpc: '2.0', id: message.id, result: {} })
        } else if (message.method === 'tools/list') {
          output({ jsonrpc: '2.0', id: message.id, result: { tools } })
        } else if (message.method === 'tools/call') {
          const params = message.params || {}
          const name = params.name
          if (typeof name !== 'string') throw new McpError('INVALID_ARGUMENT', '缺少工具名')
          const result = service.call(name, params.arguments || {})
          output({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result } })
        } else {
          const error = new McpError('METHOD_NOT_FOUND', '不存在的方法 ' + message.method)
          errorResult(message.id, error)
        }
      } catch (error) {
        errorResult(message.id, error)
      }
    }
    const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
    input.on('line', line => {
      if (!line.trim()) return
      try { handle(JSON.parse(line)) } catch (error) { errorResult(null, error) }
    })
  }
})()

// Anthropic Messages SSE as used by dsh's llm-mock-server. No external model.
import { createServer } from 'node:http'
import { once } from 'node:events'

function stream(res, model, text, input, name = 'durable_workflow') {
  function event(type, payload = {}) {
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...payload }) + '\n\n')
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  event('message_start', {
    message: {
      id: crypto.randomUUID(),
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      usage: { input_tokens: 3, output_tokens: 0 },
    },
  })
  event('content_block_start', {
    index: 0,
    content_block: input
      ? { type: 'tool_use', id: crypto.randomUUID(), name, input: {} }
      : { type: 'text', text: '' },
  })
  event('content_block_delta', {
    index: 0,
    delta: input
      ? { type: 'input_json_delta', partial_json: JSON.stringify(input) }
      : { type: 'text_delta', text },
  })
  event('content_block_stop', { index: 0 })
  event('message_delta', {
    delta: { stop_reason: input ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 3 },
  })
  event('message_stop')
  res.end()
}

export async function localModel() {
  const tools = []
  const actions = new Set()
  const calls = []
  const results = []
  const reports = []
  const held = Promise.withResolvers()
  let nextTool
  const server = createServer(async (req, res) => {
    if (!req.url.startsWith('/anthropic/v1/messages')) return res.writeHead(404).end()
    let body = ''
    for await (const part of req) body += part
    const { model, messages, tools: available } = JSON.parse(body)
    const latest = JSON.stringify(messages.at(-1))
    if (!available)
      return stream(res, model, latest.includes('REQUEST_RUN') ? 'Workflow parent' : 'Smoke test')
    if (latest.includes('tool_result')) results.push(latest)
    const workflow = available.find((tool) => tool.name === 'durable_workflow')
    for (const action of workflow?.input_schema?.properties?.action?.enum ?? []) actions.add(action)
    tools.push(available.filter((tool) => tool.name === 'durable_workflow').length)
    if (latest.includes('REQUEST_') && nextTool) {
      const input = nextTool
      nextTool = null
      return stream(res, model, '', input)
    }
    if (available.some((tool) => tool.name === 'structured_output')) {
      reports.push(latest)
      return stream(
        res,
        model,
        '',
        {
          title: 'Fixture report',
          markdown: latest.includes('Add table evidence') ? 'See Table 2 [1]' : 'Local observation [1]',
          sources: [{ label: 'Example', url: 'https://example.org/' }],
        },
        'structured_output',
      )
    }
    if (latest.includes('CHILD_REPORT')) {
      calls.push('report')
      return stream(res, model, 'LOCAL_REPORT')
    }
    if (latest.includes('CHILD_RETRY')) {
      const first = !calls.includes('retry')
      calls.push('retry')
      if (first) await held.promise
      return stream(res, model, first ? 'MISSING' : 'EVIDENCE')
    }
    if (latest.includes('CHILD_HOLD')) {
      calls.push('hold')
      return // Leave this HTTP request in flight while the test kills dsh.
    }
    stream(res, model, 'LOCAL_OK')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    origin: 'http://127.0.0.1:' + server.address().port,
    tools,
    actions,
    calls,
    results,
    reports,
    release: held.resolve,
    draft() {
      nextTool = {
        action: 'save',
        draft: {
          name: 'Local draft',
          inputs: {},
          stages: [{ id: 'start', name: 'Start', dependsOn: [], script: 'return 42' }],
        },
      }
    },
    status(runId) {
      nextTool = { action: 'status', runId }
    },
    request(id) {
      nextTool = { action: 'request', id, version: 1, requestId: 'original' }
    },
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}

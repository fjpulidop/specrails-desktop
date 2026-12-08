#!/usr/bin/env node
// Drift-proof contract for the Mobile Gateway.
//
// The gateway's /v1 surface and pairing QR are the contract between THIS repo
// (server/mobile/*) and the separate specrails-companion Flutter app. To keep the
// two from drifting, this script emits a JSON Schema describing every shape the
// gateway returns/accepts. The companion app regenerates its Dart DTOs from it:
//
//   node scripts/generate-mobile-types.mjs                 # writes the schema
//   cd ../specrails-companion
//   npx quicktype -s schema lib/data/contract/gateway.schema.json \
//     -o lib/data/gateway_dtos.g.dart --lang dart
//
// The companion uses hand-written tolerant parsers (lib/data/mcp_client.dart,
// mission_models.dart); this schema is the source of truth they mirror. Since
// protocol 3 the surface is the pairing QR, the capability handshake and the
// MCP v2 envelope of POST /v1/mcp/:tool (each tool's data is its own; see
// docs/agents/mcp.md). Keep it in sync with server/mobile/mobile-missions.ts
// (capabilities), mobile-mcp.ts and mobile-types.ts (the QR payload).

import fs from 'fs'
import path from 'path'
import url from 'url'

const __dirname = path.dirname(url.fileURLToPath(import.meta.url))

const schema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  title: 'SpecRails Mobile Gateway contract',
  definitions: {
    // The FIRST pairing QR (desktop → phone): the WebRTC offer. The QR text is a
    // codec token — one tag char (D = raw DEFLATE, R = raw UTF-8, G = gzip) plus
    // unpadded base64url of this JSON — optionally wrapped as specrails://pair?o=<token>.
    // The companion's parser is OfferPayload in lib/core/signaling.dart.
    // (The LAN QR with addrs/port/fp/claimId was retired with the /mws path.)
    QrPayload: {
      type: 'object',
      // The 'hub' / 'name' field names are frozen — mobile-app v1 wire compat — do not rename
      required: ['k', 'v', 'hub', 'name', 'sdp', 'sec'],
      properties: {
        k: { const: 'offer' },
        v: { type: 'integer' },
        hub: { type: 'string', description: 'desktop instance id (hubInstanceId)' }, // mobile-app v1 wire compat — do not rename
        name: { type: 'string', description: 'desktop display name (hubName)' },
        sdp: { type: 'string', description: 'WebRTC offer SDP (host candidates only)' },
        sec: { type: 'string', description: 'single-use pairing secret, sent back in the channel hello' },
        language: { type: ['string', 'null'] },
      },
    },
    // GET /v1/capabilities: what this Desktop serves the phone. Protocol 3:
    // everything goes through POST /v1/mcp/:tool (the REST routes of 2 are gone).
    Capabilities: {
      type: 'object',
      required: ['protocolVersion', 'features'],
      properties: {
        protocolVersion: { type: 'integer', minimum: 3 },
        features: {
          type: 'object',
          properties: {
            missions: { type: 'boolean' },
            repositories: { type: 'boolean' },
            codeExplorer: { type: 'boolean' },
            missionRailCards: { type: 'boolean' },
            missionImages: { type: 'boolean' },
            mcp: { type: 'object', description: 'tool -> actions this device may call', additionalProperties: { type: 'array', items: { type: 'string' } } },
          },
        },
        missionsUnavailableReason: { type: 'string' },
      },
    },
    // POST /v1/mcp/:tool answers the MCP v2 envelope (docs/internals/mcp-response-envelope.md).
    McpEnvelope: {
      type: 'object',
      required: ['v', 'ok'],
      properties: {
        v: { const: 2 },
        ok: { type: 'boolean' },
        summary: { type: 'string' },
        data: { type: 'object' },
        refs: { type: 'object' },
        state: {
          type: 'object',
          properties: {
            status: { type: 'string' },
            label: { type: 'string' },
            recommended: { type: 'string' },
            offers: { type: 'array', items: { $ref: '#/definitions/McpOffer' } },
          },
        },
        error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, confirmToken: { type: 'string' } } },
        page: { type: 'object', properties: { cursor: { type: ['string', 'null'] }, total: { type: 'integer' } } },
      },
    },
    McpOffer: {
      type: 'object',
      required: ['id', 'label', 'call'],
      properties: {
        id: { type: 'string' },
        label: { type: 'string' },
        effect: { type: 'string' },
        why: { type: 'string' },
        tier: { type: 'string' },
        needsConfirm: { type: 'boolean' },
        needs: { type: 'array', items: { type: 'string' } },
        off: { type: 'boolean' },
        call: { type: 'object', required: ['tool', 'args'], properties: { tool: { type: 'string' }, args: { type: 'object' } } },
      },
    },
  },
}

const outDir = path.resolve(__dirname, '..', '..', 'specrails-companion', 'lib', 'data', 'contract')
const fallbackDir = path.resolve(__dirname, '..', 'build')
const target = fs.existsSync(path.dirname(outDir)) ? outDir : fallbackDir
fs.mkdirSync(target, { recursive: true })
const outFile = path.join(target, 'gateway.schema.json')
fs.writeFileSync(outFile, JSON.stringify(schema, null, 2) + '\n')
console.log(`[generate-mobile-types] wrote ${outFile}`)
console.log('[generate-mobile-types] regenerate Dart DTOs with:')
console.log('  npx quicktype -s schema lib/data/contract/gateway.schema.json -o lib/data/gateway_dtos.g.dart --lang dart')

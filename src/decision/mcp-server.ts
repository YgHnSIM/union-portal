/**
 * Zero-dependency local stdio JSON-RPC 2.0 MCP server (protocolVersion 2024-11-05).
 * Exposes 9 decision knowledge-graph tools with redactPii defaulting to true so
 * agent contexts stay PII-minimized by default (ADR-0010).
 * Errors/logs go strictly to stderr; stdout is pure newline-delimited JSON-RPC.
 */
import readline from 'node:readline';
import type {
  BriefMode,
  DocRole,
  KgNodeKind,
  NormTier,
  VisibilityTier,
} from '../domain/decision-ontology.js';
import type {
  DecisionWorkbench,
  WorkbenchDocDateUpdateInput,
} from './workbench.js';

export type DecisionMcpTarget = Pick<
  DecisionWorkbench,
  | 'getOverview'
  | 'searchKnowledge'
  | 'getSubgraph'
  | 'getCaseWorkspace'
  | 'lookupNorms'
  | 'queryCouncilAndTerms'
  | 'readVaultDoc'
  | 'generateBrief'
> &
  Partial<
    Pick<
      DecisionWorkbench,
      | 'listUndatedDocs'
      | 'setDocDates'
      | 'suppressEdge'
      | 'restoreSuppressedEdge'
      | 'runFullAudit'
    >
  >;

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const DECISION_MCP_TOOLS: readonly McpToolDef[] = [
  {
    name: 'kg_overview',
    description: '핵심 쟁점 사안 현황, 미회신 발신 공문 경보, 시효·기한 후속조치, 운영위원회 정족수 요약을 조회합니다.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'kg_search',
    description: 'work-md 볼트 전문(FTS5, 페이지 인용 포함) 및 온톨로지 노드를 통합 검색합니다.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string', description: '검색어 (호증, 사건번호, 조문, 핵심 수치 등)' },
        caseId: { type: 'string', description: '사안 필터 (예: case:원청교섭)' },
        kind: { type: 'string', description: '노드 유형 필터 (document, norm, precedent, claim, council_item 등)' },
        tiers: {
          type: 'array',
          items: { type: 'string', enum: ['core', 'supporting', 'archive'] },
          description: '가시성 계층 필터',
        },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        redactPii: { type: 'boolean', description: '실명·연락처 마스킹 여부 (기본 true)' },
      },
    },
  },
  {
    name: 'kg_subgraph',
    description: '특정 노드(사안·조문·판례·호증·안건) 주변 k홉 지식그래프 연결망을 반환합니다.',
    inputSchema: {
      type: 'object',
      required: ['seedId'],
      properties: {
        seedId: { type: 'string' },
        hops: { type: 'integer', minimum: 1, maximum: 3 },
        tiers: {
          type: 'array',
          items: { type: 'string', enum: ['core', 'supporting', 'archive'] },
        },
        maxNodes: { type: 'integer', minimum: 10, maximum: 200 },
      },
    },
  },
  {
    name: 'kg_rebuttal_matrix',
    description: '특정 사안의 상대방 주장 ↔ 노조 반박·핵심 수치 ↔ 근거 호증 대조표를 조회합니다.',
    inputSchema: {
      type: 'object',
      required: ['caseId'],
      properties: {
        caseId: { type: 'string', description: '예: case:원청교섭 또는 원청교섭' },
      },
    },
  },
  {
    name: 'kg_timeline_actions',
    description: '사안별 수·발신 공문 체인(REPLIES_TO), 확정 마일스톤, 날짜 미확인 문서, 미회신 경과일 및 후속조치·기한을 조회합니다.',
    inputSchema: {
      type: 'object',
      required: ['caseId'],
      properties: {
        caseId: { type: 'string' },
      },
    },
  },
  {
    name: 'kg_norm_lookup',
    description: '단체협약·조합규약 조문 원문, 별도합의 개정 연혁(AMENDS_NORM, 날짜순), 고용노동부 지침 페이지 검색 결과를 조회합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        tier: { type: 'string', enum: ['statute', 'enforcement_decree', 'admin_guideline', 'cba', 'side_agreement', 'wage_agreement', 'work_rule', 'union_bylaws'] },
        articleNo: { type: 'string', description: '예: 제38조, 제46조' },
      },
    },
  },
  {
    name: 'kg_council_and_terms',
    description: '노사협의회 안건(우본·공생협의체 연계 및 미이행 필터)과 고용형태별 임금·수당·병가 처우 시계열 비교표를 조회합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        resolutionStatus: { type: 'string' },
        principalOnly: { type: 'boolean' },
        caseId: { type: 'string' },
        termCategory: { type: 'string' },
      },
    },
  },
  {
    name: 'kg_read_doc',
    description: 'work-md 볼트의 개별 메타데이터 MD 문서 원문을 조회합니다(기본 실명·연락처 마스킹).',
    inputSchema: {
      type: 'object',
      required: ['docId'],
      properties: {
        docId: { type: 'string' },
        redactPii: { type: 'boolean', description: '기본 true' },
      },
    },
  },
  {
    name: 'kg_generate_brief',
    description: '목적별 의사결정 브리프(교섭/공문/심문회의/운영위원회 상정 정족수 포함)를 마크다운으로 생성합니다.',
    inputSchema: {
      type: 'object',
      required: ['caseId', 'mode'],
      properties: {
        caseId: { type: 'string' },
        agendaId: { type: 'string' },
        mode: { type: 'string', enum: ['negotiation', 'letter', 'hearing', 'op_committee'] },
        redactPii: { type: 'boolean', description: '기본 true' },
      },
    },
  },
  {
    name: 'kg_list_undated_docs',
    description: '날짜 미확인(undated, confirmed_undated 제외) 문서 목록과 후보 날짜(dateCandidates) 미리보기를 조회합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        caseId: { type: 'string' },
        docRole: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        redactPii: { type: 'boolean', description: '기본 true' },
      },
    },
  },
  {
    name: 'kg_set_doc_date',
    description: '문서 날짜를 개별 MD frontmatter 단일 정본에 배치 확정합니다(최대 50건, raw_mtime_ref_only 자동 확정 거부).',
    inputSchema: {
      type: 'object',
      required: ['entries'],
      properties: {
        entries: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: {
            type: 'object',
            required: ['docId', 'issuedOn', 'datePrecision', 'dateStatus'],
            properties: {
              docId: { type: 'string' },
              issuedOn: { type: ['string', 'null'] },
              datePrecision: { type: 'string', enum: ['exact_day', 'month_only', 'undated'] },
              dateStatus: { type: 'string', enum: ['confirmed', 'confirmed_undated'] },
              candidateSource: { type: 'string' },
            },
          },
        },
        sync: { type: 'boolean', description: '갱신 후 지식그래프 동기화 여부 (기본 true)' },
      },
    },
  },
  {
    name: 'kg_suppress_edge',
    description: '자동 생성·파생된 오탐 관계를 사안 파일(suppressedEdgeIds)에 등록해 숨깁니다(curated 관계 거부).',
    inputSchema: {
      type: 'object',
      required: ['caseId', 'edgeId'],
      properties: {
        caseId: { type: 'string' },
        edgeId: { type: 'string' },
      },
    },
  },
  {
    name: 'kg_restore_edge',
    description: '숨김 처리된 관계 ID를 사안 파일에서 제거해 복원하고 즉시 재계산합니다.',
    inputSchema: {
      type: 'object',
      required: ['caseId', 'edgeId'],
      properties: {
        caseId: { type: 'string' },
        edgeId: { type: 'string' },
      },
    },
  },
  {
    name: 'kg_audit_graph',
    description: '볼트 정합성(Stage 1) 및 지식그래프 의미 감사 지표(Stage 2)를 조회합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        runSync: { type: 'boolean', description: '감사 전 sync 선행 실행 여부' },
      },
    },
  },
];

export async function handleDecisionMcpRequest(
  service: DecisionMcpTarget,
  req: JsonRpcRequest,
): Promise<Record<string, unknown> | null> {
  if (req.method === 'notifications/initialized' || req.method === 'initialized') {
    return null;
  }

  if (req.id === undefined) {
    return null;
  }

  try {
    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'union-portal-decision-kg',
            version: '0.1.0',
          },
        },
      };
    }

    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: { tools: DECISION_MCP_TOOLS },
      };
    }

    if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const redactPii = args.redactPii !== false;

      let resultData: unknown;
      if (name === 'kg_overview') {
        resultData = await service.getOverview();
      } else if (name === 'kg_search') {
        const tiers = Array.isArray(args.tiers)
          ? (args.tiers.map(String) as VisibilityTier[])
          : undefined;
        resultData = await service.searchKnowledge({
          query: String(args.query ?? ''),
          caseId: args.caseId ? String(args.caseId) : undefined,
          kind: args.kind ? (String(args.kind) as KgNodeKind) : undefined,
          tiers,
          limit: args.limit ? Number(args.limit) : 20,
          redactPii,
        });
      } else if (name === 'kg_subgraph') {
        const tiers = Array.isArray(args.tiers)
          ? (args.tiers.map(String) as VisibilityTier[])
          : undefined;
        resultData = await service.getSubgraph({
          seedId: String(args.seedId ?? ''),
          hops: args.hops ? Number(args.hops) : 2,
          tiers,
          maxNodes: args.maxNodes ? Number(args.maxNodes) : undefined,
        });
      } else if (name === 'kg_rebuttal_matrix') {
        const ws = await service.getCaseWorkspace(String(args.caseId ?? ''));
        resultData = ws ? { caseNode: ws.caseNode, rebuttals: ws.rebuttals } : { error: 'case not found' };
      } else if (name === 'kg_timeline_actions') {
        const ws = await service.getCaseWorkspace(String(args.caseId ?? ''));
        resultData = ws
          ? {
              caseNode: ws.caseNode,
              letterChains: ws.letterChains,
              datedMilestones: ws.briefingView.pastMilestones,
              undatedDocs: ws.briefingView.undatedDocs,
              monthOnlyPendingLetters: ws.alerts.monthOnlyPendingLetters ?? [],
              unansweredLetters: ws.alerts.unansweredLetters.filter(
                (u) => !u.caseId || u.caseId === ws.caseNode.nodeId,
              ),
              actions: ws.alerts.actions.filter((a) => a.caseId === ws.caseNode.nodeId),
              recentDocuments: ws.documents.slice(0, 30),
            }
          : { error: 'case not found' };
      } else if (name === 'kg_norm_lookup') {
        resultData = await service.lookupNorms({
          query: args.query ? String(args.query) : undefined,
          tier: args.tier ? (String(args.tier) as NormTier) : undefined,
          articleNo: args.articleNo ? String(args.articleNo) : undefined,
        });
      } else if (name === 'kg_council_and_terms') {
        resultData = await service.queryCouncilAndTerms({
          query: args.query ? String(args.query) : undefined,
          resolutionStatus: args.resolutionStatus ? String(args.resolutionStatus) : undefined,
          principalOnly: args.principalOnly === true,
          caseId: args.caseId ? String(args.caseId) : undefined,
          termCategory: args.termCategory ? String(args.termCategory) : undefined,
        });
      } else if (name === 'kg_read_doc') {
        const doc = await service.readVaultDoc(String(args.docId ?? ''), { redactPii });
        resultData = doc ?? { error: 'document not found' };
      } else if (name === 'kg_generate_brief') {
        const rawMode = String(args.mode ?? 'negotiation');
        const mode: BriefMode = (rawMode === 'committee' ? 'op_committee' : rawMode) as BriefMode;
        const brief = await service.generateBrief({
          caseId: String(args.caseId ?? ''),
          agendaId: args.agendaId ? String(args.agendaId) : undefined,
          mode,
          redactPii,
        });
        resultData = {
          title: brief.title,
          mode: brief.mode,
          redacted: brief.redacted,
          markdown: brief.markdown,
        };
      } else if (name === 'kg_list_undated_docs') {
        if (!service.listUndatedDocs) {
          return {
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32000, message: 'kg_list_undated_docs is not supported in this target' },
          };
        }
        resultData = await service.listUndatedDocs({
          caseId: args.caseId ? String(args.caseId) : undefined,
          docRole: args.docRole ? (String(args.docRole) as DocRole) : undefined,
          limit: args.limit ? Number(args.limit) : undefined,
          redactPii,
        });
      } else if (name === 'kg_set_doc_date') {
        if (!service.setDocDates) {
          return {
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32000, message: 'kg_set_doc_date is not supported in this target' },
          };
        }
        const entries = Array.isArray(args.entries)
          ? (args.entries as WorkbenchDocDateUpdateInput[])
          : [];
        resultData = await service.setDocDates(entries, { sync: args.sync !== false });
      } else if (name === 'kg_suppress_edge') {
        if (!service.suppressEdge) {
          return {
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32000, message: 'kg_suppress_edge is not supported in this target' },
          };
        }
        resultData = await service.suppressEdge(
          String(args.caseId ?? ''),
          String(args.edgeId ?? ''),
        );
      } else if (name === 'kg_restore_edge') {
        if (!service.restoreSuppressedEdge) {
          return {
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32000, message: 'kg_restore_edge is not supported in this target' },
          };
        }
        resultData = await service.restoreSuppressedEdge(
          String(args.caseId ?? ''),
          String(args.edgeId ?? ''),
        );
      } else if (name === 'kg_audit_graph') {
        if (!service.runFullAudit) {
          return {
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32000, message: 'kg_audit_graph is not supported in this target' },
          };
        }
        resultData = await service.runFullAudit({ runSync: args.runSync === true });
      } else {
        return {
          jsonrpc: '2.0',
          id: req.id,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(resultData, null, 2) }],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id: req.id,
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

export async function runDecisionMcpStdio(service: DecisionMcpTarget): Promise<void> {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  process.stderr.write('[decision-mcp] union-portal-decision-kg stdio server ready\n');

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      process.stdout.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n',
      );
      continue;
    }
    const response = await handleDecisionMcpRequest(service, parsed);
    if (response) {
      process.stdout.write(JSON.stringify(response) + '\n');
    }
  }
}

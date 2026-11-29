// Logical communication topology on React Flow: pan, zoom, draggable nodes. Everything shown is
// read from the engine snapshot; dragging only changes the on-screen layout, never the scenario.

import { Background, BackgroundVariant, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeChange, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useCallback, useState } from 'react';
import type { EngineSnapshot, MessageRecord, Scenario, TimingMode } from '../../shared/domain.ts';
import { currentHop, linkColour, relevantSatelliteIds, selectedRouteLinkIds, type Selection } from './shared.ts';

interface Props {
  snapshot: EngineSnapshot;
  scenario: Scenario;
  selection: Selection;
  selectedMessage: MessageRecord | null;
  onSelect: (selection: Selection) => void;
}

type GroundData = { label: string; kind: string; up: boolean; selected: boolean; timing: { mode: TimingMode; uncertaintyNs: number | null } | null };
type SatelliteData = { label: string; selected: boolean; serving: boolean };
type PacketData = { label: string };
type LabelData = { text: string };

/** Invisible centre handles so straight edges run centre to centre. */
function CentreHandles() {
  return (
    <>
      <Handle type="target" position={Position.Top} className="rf-centre-handle" isConnectable={false} />
      <Handle type="source" position={Position.Top} className="rf-centre-handle" isConnectable={false} />
    </>
  );
}

const GROUND_ICON: Record<string, string> = { gateway: '📡', userTerminal: '📶', server: '🖥' };

function GroundNode({ data }: NodeProps<Node<GroundData>>) {
  const timingClass = data.timing ? (data.timing.mode === 'locked' ? 'ok' : data.timing.mode === 'holdover' ? 'warn' : 'bad') : '';
  return (
    <div className={`rf-ground${data.up ? '' : ' down'}${data.selected ? ' selected' : ''}`}>
      <CentreHandles />
      <span className="rf-icon" aria-hidden="true">
        {GROUND_ICON[data.kind] ?? '●'}
      </span>
      <div>
        <div className="rf-title">{data.label}</div>
        <div className="rf-sub">
          {data.kind}
          {data.up ? '' : ' · down'}
        </div>
        {data.timing ? (
          <div className={`rf-timing ${timingClass}`}>
            ⏱ {data.timing.mode} {data.timing.uncertaintyNs === null ? '—' : `${data.timing.uncertaintyNs.toFixed(0)} ns`}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SatelliteNode({ data }: NodeProps<Node<SatelliteData>>) {
  return (
    <div className={`rf-satellite${data.selected ? ' selected' : ''}${data.serving ? ' serving' : ''}`}>
      <CentreHandles />
      <span className="rf-diamond" aria-hidden="true" />
      <span className="rf-sat-label">{data.label}</span>
    </div>
  );
}

function PacketNode({ data }: NodeProps<Node<PacketData>>) {
  return (
    <div className="rf-packet">
      <CentreHandles />
      <span className="rf-packet-dot" />
      <span className="rf-packet-label">{data.label}</span>
    </div>
  );
}

function LabelNode({ data }: NodeProps<Node<LabelData>>) {
  return <div className="rf-segment-label">{data.text}</div>;
}

const NODE_TYPES = { ground: GroundNode, satellite: SatelliteNode, packet: PacketNode, label: LabelNode };

export function TopologyView({ snapshot, scenario, selection, selectedMessage, onSelect }: Props) {
  // On-screen layout overrides from dragging (view-only state).
  const [dragged, setDragged] = useState<Record<string, { x: number; y: number }>>({});
  const routeLinks = selectedRouteLinkIds(selectedMessage);
  const satelliteIds = relevantSatelliteIds(snapshot, routeLinks, selection);
  const moving = currentHop(selectedMessage, snapshot.simTimeMs);

  const positions = new Map<string, { x: number; y: number }>();
  for (const node of scenario.groundNodes) positions.set(node.id, dragged[node.id] ?? node.topologyPosition);
  satelliteIds.forEach((id, index) => {
    positions.set(id, dragged[id] ?? { x: 200 + ((index + 0.5) * 500) / Math.max(1, satelliteIds.length), y: index % 2 === 0 ? -70 : -20 });
  });
  const shown = new Set(positions.keys());
  const links = snapshot.links.filter((link) => shown.has(link.nodeAId) && shown.has(link.nodeBId) && (link.eligible || routeLinks.has(link.id)));
  const servingSatellites = new Set(links.filter((link) => link.active && link.kind === 'ground-satellite').map((link) => link.nodeBId));
  const operational = new Set(snapshot.operationalNodeIds);
  const timingByNode = new Map(
    snapshot.timing.map((state) => [scenario.timingReceivers.find((receiver) => receiver.id === state.receiverId)?.nodeId ?? '', state]),
  );

  const nodes: Node[] = [
    {
      id: '__space',
      type: 'label',
      position: { x: -40, y: -140 },
      data: { text: `Space segment — serving and routed satellites only (${satelliteIds.length} of ${snapshot.satellites.length})` },
      draggable: false,
      selectable: false,
    },
    { id: '__ground', type: 'label', position: { x: -40, y: 72 }, data: { text: 'Ground and terrestrial segment' }, draggable: false, selectable: false },
    ...satelliteIds.map(
      (id): Node<SatelliteData> => ({
        id,
        type: 'satellite',
        position: positions.get(id) ?? { x: 0, y: 0 },
        origin: [0.5, 0.5],
        data: { label: id, selected: selection?.kind === 'satellite' && selection.id === id, serving: servingSatellites.has(id) },
      }),
    ),
    ...scenario.groundNodes.map((node): Node<GroundData> => {
      const timing = timingByNode.get(node.id);
      return {
        id: node.id,
        type: 'ground',
        position: positions.get(node.id) ?? node.topologyPosition,
        origin: [0.5, 0.5],
        data: {
          label: node.id,
          kind: node.kind,
          up: node.enabled && operational.has(node.id),
          selected: selection?.kind === 'node' && selection.id === node.id,
          timing: timing ? { mode: timing.mode, uncertaintyNs: timing.estimatedUncertaintyNs } : null,
        },
      };
    }),
  ];
  if (moving) {
    const from = positions.get(moving.hop.fromId);
    const to = positions.get(moving.hop.toId);
    if (from && to) {
      nodes.push({
        id: '__packet',
        type: 'packet',
        position: { x: from.x + (to.x - from.x) * moving.fraction, y: from.y + (to.y - from.y) * moving.fraction },
        origin: [0.5, 0.5],
        data: { label: selectedMessage?.id ?? '' },
        draggable: false,
        selectable: false,
        zIndex: 10,
      });
    }
  }

  const edges: Edge[] = links.map((link) => {
    const onRoute = routeLinks.has(link.id);
    const selected = selection?.kind === 'link' && selection.id === link.id;
    return {
      id: link.id,
      source: link.nodeAId,
      target: link.nodeBId,
      type: 'straight',
      animated: onRoute,
      interactionWidth: 14,
      style: {
        stroke: onRoute ? 'var(--packet)' : linkColour(link),
        strokeWidth: selected ? 3.5 : onRoute ? 2.8 : link.active ? 1.8 : 1,
        ...(link.active || onRoute ? {} : { strokeDasharray: '4 4' }),
        opacity: link.active || onRoute ? 1 : 0.45,
      },
      ariaLabel: `${link.id}${link.active ? ' (serving)' : ' (eligible, not assigned)'}`,
    };
  });

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const moves: Record<string, { x: number; y: number }> = {};
    for (const change of changes) if (change.type === 'position' && change.position) moves[change.id] = change.position;
    if (Object.keys(moves).length > 0) setDragged((current) => ({ ...current, ...moves }));
  }, []);

  return (
    <div className="view-canvas topology-flow" role="region" aria-label="Logical communication topology">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => {
          if (node.type === 'satellite') onSelect({ kind: 'satellite', id: node.id });
          else if (node.type === 'ground') onSelect({ kind: 'node', id: node.id });
        }}
        onEdgeClick={(_, edge) => onSelect({ kind: 'link', id: edge.id })}
        colorMode="dark"
        fitView
        fitViewOptions={{ padding: 0.12 }}
        minZoom={0.3}
        maxZoom={3}
        nodesConnectable={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#2a3340" />
        <Controls showInteractive={false} />
      </ReactFlow>
      <div className="legend">
        <div>
          <span className="swatch" style={{ background: 'var(--link-ka)' }} />
          Ka ground–satellite
        </div>
        <div>
          <span className="swatch" style={{ background: 'var(--link-ku)' }} />
          Ku ground–satellite
        </div>
        <div>
          <span className="swatch" style={{ background: 'var(--link-isl)' }} />
          Optical ISL
        </div>
        <div>
          <span className="swatch" style={{ background: 'var(--link-terrestrial)' }} />
          Terrestrial
        </div>
        <div>
          <span className="swatch" style={{ background: 'var(--packet)' }} />
          Selected message route (animated)
        </div>
        <div className="faint">dashed = eligible, not assigned · drag nodes, scroll to zoom</div>
      </div>
    </div>
  );
}

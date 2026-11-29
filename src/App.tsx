// Application shell: menu bar, mode tabs (Overview, Pitch, Design, Simulate, Assess, Business case),
// playback toolbar, resizable side panels and the status bar. It owns only view state (mode, selection,
// panel sizes); the simulation itself lives on the server and arrives as snapshots via useEngineStream.

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { MessageRecord, TraceEvent } from '../shared/domain.ts';
import { api, useEngineStream, type DatasetsResponse, type ScenarioResponse } from './api.ts';
import wordmark from './assets/minerva-wordmark-480.png';
import { errorMessage, simClock } from './format.ts';
import { AssessView } from './panels/AssessView.tsx';
import { EventLog, MessageTable, PacketTrace } from './panels/BottomPanels.tsx';
import { Inspector } from './panels/Inspector.tsx';
import { ComponentsPanel, DataSourcesPanel, DependenciesPanel, IncidentsPanel, SatelliteCatalogue } from './panels/LeftPanels.tsx';
import { OrbitalView } from './views/OrbitalView.tsx';
import { OverviewView } from './panels/OverviewView.tsx';
import { PitchView } from './views/PitchView.tsx';
import { BusinessCaseView } from './panels/BusinessCaseView.tsx';
import type { TourTarget } from './panels/GuidedTour.tsx';
import { AlertTicker } from './panels/AlertTicker.tsx';
import { EditorPanel } from './panels/EditorPanel.tsx';
import type { Selection } from './views/shared.ts';
import { TopologyView } from './views/TopologyView.tsx';
import { WorldMapView } from './views/WorldMapView.tsx';

type Mode = 'Overview' | 'Pitch' | 'Design' | 'Simulate' | 'Assess' | 'Business case';
type MainView = 'Topology' | 'World Map' | 'Orbital View';
type LeftTab = 'Editor' | 'Components' | 'Satellites' | 'Dependencies' | 'Data sources' | 'Incidents';
type BottomTab = 'Packet trace' | 'Messages' | 'Communication' | 'Security' | 'Environment' | 'Timing' | 'Engine';

const SPEEDS = [1, 2, 5, 10, 30, 60];

function Menu({
  label,
  items,
  open,
  onToggle,
}: {
  label: string;
  items: Array<{ label: string; action: () => void } | 'separator'>;
  open: boolean;
  onToggle: (label: string | null) => void;
}) {
  return (
    <div className={`menu ${open ? 'open' : ''}`}>
      <button aria-haspopup="true" aria-expanded={open} onClick={() => onToggle(open ? null : label)}>
        {label}
      </button>
      {open && (
        <div className="menu-items" role="menu">
          {items.map((item, index) =>
            item === 'separator' ? (
              <hr key={index} />
            ) : (
              <button
                key={item.label}
                role="menuitem"
                onClick={() => {
                  onToggle(null);
                  item.action();
                }}
              >
                {item.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

function useDrag(onDelta: (delta: number) => void, axis: 'x' | 'y') {
  return (event: ReactPointerEvent<HTMLDivElement>) => {
    let last = axis === 'x' ? event.clientX : event.clientY;
    const move = (moveEvent: PointerEvent) => {
      const current = axis === 'x' ? moveEvent.clientX : moveEvent.clientY;
      onDelta(current - last);
      last = current;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
}

export function App() {
  const stream = useEngineStream();
  const snapshot = stream.snapshot;
  const [mode, setMode] = useState<Mode>('Overview');
  const [mainView, setMainView] = useState<MainView>('Topology');
  const [leftTab, setLeftTab] = useState<LeftTab>('Components');
  const [bottomTab, setBottomTab] = useState<BottomTab>('Packet trace');
  // A selected message belongs to the engine generation it was selected in: after a reset the
  // engine is rebuilt and that message no longer exists, so the selection lapses.
  const [selectionState, setSelectionState] = useState<{ value: Selection; generation: number }>({ value: null, generation: 0 });
  const selection = selectionState.value?.kind === 'message' && selectionState.generation !== stream.generation ? null : selectionState.value;
  const setSelection = useCallback((value: Selection) => setSelectionState({ value, generation: stream.generation }), [stream.generation]);
  const [loadedMessage, setLoadedMessage] = useState<{ id: string; message: MessageRecord; trace: TraceEvent[] } | null>(null);
  const [scenarioInfo, setScenarioInfo] = useState<ScenarioResponse | null>(null);
  const [datasets, setDatasets] = useState<DatasetsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [panels, setPanels] = useState({ left: true, right: true, bottom: true });
  const [sizes, setSizes] = useState({ left: 300, right: 400, bottom: 240 });
  const [showNavigation, setShowNavigation] = useState(true);
  const [placing, setPlacing] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const reportError = useCallback((message: string) => setError(message), []);
  const act = (operation: Promise<unknown>) => operation.catch((caught: unknown) => reportError(errorMessage(caught)));

  // Scenario configuration changes only on structural edits or reset; refresh on generation change and periodically.
  const structuralKey = snapshot
    ? `${stream.generation}:${snapshot.satellites.length}:${snapshot.log.filter((entry) => entry.category === 'engine').length}`
    : '';
  useEffect(() => {
    api.scenario().then(setScenarioInfo, (caught: unknown) => reportError(String(caught)));
  }, [structuralKey, reportError]);
  useEffect(() => {
    api.datasets().then(setDatasets, (caught: unknown) => reportError(String(caught)));
  }, [reportError]);

  const selectedMessageId = selection?.kind === 'message' ? selection.id : null;
  const messageRefreshKey = snapshot ? `${snapshot.simTimeMs}:${snapshot.pendingEvents}` : '';
  useEffect(() => {
    if (!selectedMessageId) return;
    let cancelled = false;
    api.message(selectedMessageId).then(
      (result) => {
        if (!cancelled) setLoadedMessage({ id: selectedMessageId, ...result });
      },
      () => {
        if (!cancelled) setLoadedMessage(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [selectedMessageId, messageRefreshKey, stream.generation]);
  const selectedMessage = loadedMessage && loadedMessage.id === selectedMessageId ? loadedMessage : null;

  const saveProject = () => {
    window.location.href = '/api/project';
  };
  const loadProject = () => fileInput.current?.click();
  const onProjectFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      await api.loadProject(JSON.parse(await file.text()));
      setSelection(null);
    } catch (caught) {
      reportError(errorMessage(caught));
    }
  };

  const leftDrag = useDrag((delta) => setSizes((current) => ({ ...current, left: Math.max(200, Math.min(600, current.left + delta)) })), 'x');
  const rightDrag = useDrag((delta) => setSizes((current) => ({ ...current, right: Math.max(260, Math.min(800, current.right - delta)) })), 'x');
  const bottomDrag = useDrag((delta) => setSizes((current) => ({ ...current, bottom: Math.max(100, Math.min(600, current.bottom - delta)) })), 'y');

  if (!snapshot || !scenarioInfo) {
    return (
      <div style={{ padding: 24 }} className="muted">
        {stream.connected ? 'Loading scenario…' : 'Connecting to MINERVA engine at /api/events…'}
      </div>
    );
  }
  const scenario = scenarioInfo.scenario;
  const finished = snapshot.simTimeMs >= snapshot.durationMs;
  const leftTabs: LeftTab[] =
    mode === 'Design'
      ? ['Editor', 'Components', 'Satellites', 'Dependencies', 'Data sources']
      : ['Components', 'Satellites', 'Incidents', 'Dependencies', 'Data sources'];
  const effectiveLeftTab = leftTabs.includes(leftTab) ? leftTab : 'Components';

  // The Overview is a full-width dashboard; the engineering panels belong to the other modes.
  const shown = mode === 'Overview' || mode === 'Business case' || mode === 'Pitch' ? { left: false, right: false, bottom: false } : panels;
  const navigate = (target: TourTarget) => {
    if (target === 'assess') return setMode('Assess');
    if (target === 'design') {
      setMode('Design');
      setLeftTab('Editor');
      setMainView('World Map');
      return;
    }
    setMode('Simulate');
    if (target === 'incidents') setLeftTab('Incidents');
    if (target === 'map') setMainView('World Map');
    if (target === 'globe') setMainView('Orbital View');
  };
  const columns = [shown.left ? `${sizes.left}px 4px` : '', '1fr', shown.right ? `4px ${sizes.right}px` : ''].filter(Boolean).join(' ');

  return (
    <div className="app" onClick={() => openMenu && setOpenMenu(null)}>
      <div className="menubar" onClick={(event) => event.stopPropagation()}>
        <img className="brand-logo" src={wordmark} alt="MINERVA" />
        <Menu
          label="File"
          open={openMenu === 'File'}
          onToggle={setOpenMenu}
          items={[
            { label: 'Save project (.json)', action: saveProject },
            { label: 'Load project…', action: loadProject },
            'separator',
            {
              label: 'Export assessment report (.md)',
              action: () => {
                window.location.href = '/api/assessment/report.md';
              },
            },
          ]}
        />
        <Menu
          label="Edit"
          open={openMenu === 'Edit'}
          onToggle={setOpenMenu}
          items={[
            { label: 'Restore default constellations', action: () => void act(api.satellite({ action: 'restore-defaults' })) },
            { label: 'Clear selection', action: () => setSelection(null) },
          ]}
        />
        <Menu
          label="View"
          open={openMenu === 'View'}
          onToggle={setOpenMenu}
          items={[
            { label: `${panels.left ? 'Hide' : 'Show'} left panel`, action: () => setPanels((current) => ({ ...current, left: !current.left })) },
            { label: `${panels.right ? 'Hide' : 'Show'} inspector`, action: () => setPanels((current) => ({ ...current, right: !current.right })) },
            { label: `${panels.bottom ? 'Hide' : 'Show'} bottom panel`, action: () => setPanels((current) => ({ ...current, bottom: !current.bottom })) },
            { label: `${showNavigation ? 'Hide' : 'Show'} Galileo satellites`, action: () => setShowNavigation(!showNavigation) },
          ]}
        />
        <Menu
          label="Simulation"
          open={openMenu === 'Simulation'}
          onToggle={setOpenMenu}
          items={[
            { label: 'Run', action: () => void act(api.control('run')) },
            { label: 'Pause', action: () => void act(api.control('pause')) },
            { label: 'Reset (invalidate all pending events)', action: () => void act(api.control('reset')) },
            'separator',
            { label: 'Classical profile (reset)', action: () => void act(api.profile('classical')) },
            { label: 'Post-quantum profile (reset)', action: () => void act(api.profile('post-quantum')) },
            { label: 'Hybrid classical + PQ profile (reset)', action: () => void act(api.profile('hybrid')) },
            'separator',
            { label: 'Synthetic Walker constellation (reset)', action: () => void act(api.constellation('synthetic')) },
            { label: 'Real LEO geometry — CelesTrak GP / SGP4 (reset)', action: () => void act(api.constellation('celestrak-gp')) },
          ]}
        />
        <Menu
          label="Help"
          open={openMenu === 'Help'}
          onToggle={setOpenMenu}
          items={[
            {
              label: 'Show data provenance',
              action: () => {
                setPanels((current) => ({ ...current, left: true }));
                setLeftTab('Data sources');
              },
            },
            {
              label: 'About: docs/ in the installation folder',
              action: () => reportError('Documentation: README.md and docs/ (model assumptions, provenance, limitations, demo script).'),
            },
          ]}
        />
        <input ref={fileInput} type="file" accept="application/json" hidden onChange={(event) => void onProjectFile(event.target.files?.[0])} />
        <span style={{ flex: 1 }} />
        <label className="faint scenario-switch">
          Scenario{' '}
          <select
            value={stream.presetId}
            aria-label="Built-in scenario"
            onChange={(event) => void act(api.preset(event.target.value === 'world' ? 'world' : 'turin'))}
          >
            <option value="turin">Turin — European secure satcom</option>
            <option value="world">World — 11 real sites, real OneWeb orbits</option>
          </select>
        </label>
      </div>

      <div className="modebar" role="tablist" aria-label="Operating mode">
        {(['Overview', 'Pitch', 'Design', 'Simulate', 'Assess', 'Business case'] as Mode[]).map((name) => (
          <button
            key={name}
            aria-pressed={mode === name}
            onClick={() => {
              setMode(name);
              setPlacing(false);
              if (name === 'Design') {
                setLeftTab('Editor');
                setMainView('World Map');
              }
            }}
          >
            {name}
          </button>
        ))}
      </div>

      <div className="toolbar">
        <button className="btn primary" disabled={snapshot.running || finished} onClick={() => void act(api.control('run'))}>
          ▶ Run
        </button>
        <button className="btn" disabled={!snapshot.running} onClick={() => void act(api.control('pause'))}>
          ❚❚ Pause
        </button>
        <button className="btn" disabled={finished} onClick={() => void act(api.control('step'))} title="Process exactly one engine event">
          Next event
        </button>
        <button
          className="btn"
          disabled={!selectedMessageId || finished}
          onClick={() => selectedMessageId && void act(api.control('next-hop', { messageId: selectedMessageId }))}
          title="Advance until the selected message's next hop event"
        >
          Next hop
        </button>
        <button className="btn" disabled={finished} onClick={() => void act(api.control('next-packet'))} title="Advance until the next message is created">
          Next packet
        </button>
        <button
          className="btn danger"
          onClick={() => {
            setSelection(null);
            void act(api.control('reset'));
          }}
        >
          ⟲ Reset
        </button>
        <span className="separator" />
        <label className="muted">Speed</label>
        <select value={snapshot.speed} onChange={(event) => void act(api.control('speed', { speed: Number(event.target.value) }))} aria-label="Playback speed">
          {SPEEDS.map((speed) => (
            <option key={speed} value={speed}>
              {speed}×
            </option>
          ))}
        </select>
        <span className="separator" />
        <span className="clock">{simClock(snapshot.simTimeMs, snapshot.epochIso)}</span>
        <span className="faint">
          / {(snapshot.durationMs / 1000).toFixed(0)} s · {snapshot.pendingEvents} pending events · profile {snapshot.cryptoProfile}
        </span>
        {selectedMessageId && <span className="badge in-flight">following {selectedMessageId}</span>}
        <span style={{ flex: 1 }} />
        <AlertTicker log={snapshot.log} simTimeMs={snapshot.simTimeMs} />
      </div>

      <div style={{ display: 'grid', gridTemplateRows: shown.bottom && mode !== 'Assess' ? `1fr 4px ${sizes.bottom}px` : '1fr', minHeight: 0 }}>
        <div className="workspace" style={{ gridTemplateColumns: columns }}>
          {shown.left && (
            <>
              <div className="panel">
                <div className="panel-tabs" role="tablist">
                  {leftTabs.map((name) => (
                    <button key={name} role="tab" aria-selected={effectiveLeftTab === name} onClick={() => setLeftTab(name)}>
                      {name}
                    </button>
                  ))}
                </div>
                <div className="panel-body">
                  {effectiveLeftTab === 'Components' && (
                    <ComponentsPanel scenario={scenario} snapshot={snapshot} selection={selection} onSelect={setSelection} onError={reportError} />
                  )}
                  {effectiveLeftTab === 'Satellites' && (
                    <SatelliteCatalogue scenario={scenario} selection={selection} onSelect={setSelection} onError={reportError} />
                  )}
                  {effectiveLeftTab === 'Dependencies' && <DependenciesPanel snapshot={snapshot} scenarioInfo={scenarioInfo} />}
                  {effectiveLeftTab === 'Data sources' && <DataSourcesPanel datasets={datasets} />}
                  {effectiveLeftTab === 'Editor' && (
                    <EditorPanel
                      scenario={scenario}
                      placing={placing}
                      onPlacingChange={(value) => {
                        setPlacing(value);
                        if (value) setMainView('World Map');
                      }}
                      onError={reportError}
                    />
                  )}
                  {effectiveLeftTab === 'Incidents' && <IncidentsPanel scenario={scenario} snapshot={snapshot} onError={reportError} />}
                </div>
              </div>
              <div className="splitter-v" onPointerDown={leftDrag} role="separator" aria-orientation="vertical" />
            </>
          )}
          <div className="main-view">
            {mode === 'Pitch' ? (
              <PitchView snapshot={snapshot} scenario={scenario} presetId={stream.presetId} onAssess={() => setMode('Assess')} onError={reportError} />
            ) : mode === 'Overview' ? (
              <OverviewView snapshot={snapshot} datasets={datasets} scenario={scenario} onError={reportError} onNavigate={navigate} />
            ) : mode === 'Business case' ? (
              <BusinessCaseView assessmentStatus={stream.assessmentStatus} onNavigate={navigate} onError={reportError} />
            ) : mode === 'Assess' ? (
              <AssessView assessmentStatus={stream.assessmentStatus} onError={reportError} />
            ) : (
              <>
                <div className="panel-tabs" role="tablist">
                  {(['Topology', 'World Map', 'Orbital View'] as MainView[]).map((name) => (
                    <button key={name} role="tab" aria-selected={mainView === name} onClick={() => setMainView(name)}>
                      {name}
                    </button>
                  ))}
                </div>
                {mainView === 'Topology' && (
                  <TopologyView
                    snapshot={snapshot}
                    scenario={scenario}
                    selection={selection}
                    selectedMessage={selectedMessage?.message ?? null}
                    onSelect={setSelection}
                  />
                )}
                {mainView === 'World Map' && (
                  <WorldMapView
                    onPlacePoint={
                      placing && mode === 'Design'
                        ? (latitudeDeg, longitudeDeg) => {
                            setPlacing(false);
                            const name = `User ${scenario.groundNodes.filter((node) => node.kind === 'gateway').length + 1}`;
                            void act(
                              api.editScenario([
                                { op: 'addGateway', name, latitudeDeg, longitudeDeg, altitudeM: 10, antennaCount: 3, eirpDbw: 60, gOverTDbPerK: 14 },
                              ]),
                            );
                          }
                        : undefined
                    }
                    snapshot={snapshot}
                    scenario={scenario}
                    selection={selection}
                    selectedMessage={selectedMessage?.message ?? null}
                    showNavigation={showNavigation}
                    onSelect={setSelection}
                  />
                )}
                {mainView === 'Orbital View' && (
                  <OrbitalView
                    snapshot={snapshot}
                    scenario={scenario}
                    selection={selection}
                    selectedMessage={selectedMessage?.message ?? null}
                    showNavigation={showNavigation}
                    onSelect={setSelection}
                  />
                )}
              </>
            )}
          </div>
          {shown.right && (
            <>
              <div className="splitter-v" onPointerDown={rightDrag} role="separator" aria-orientation="vertical" />
              <div className="panel">
                <div className="panel-tabs">
                  <button aria-selected="true">Inspector{selection ? ` — ${selection.kind} ${selection.id}` : ''}</button>
                </div>
                <div className="panel-body flush">
                  <div style={{ padding: selection?.kind === 'message' ? 0 : 8 }}>
                    <Inspector
                      snapshot={snapshot}
                      scenario={scenario}
                      selection={selection}
                      selectedMessage={selectedMessage}
                      onSelect={setSelection}
                      onError={reportError}
                    />
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
        {shown.bottom && mode !== 'Assess' && (
          <>
            <div className="splitter-h" onPointerDown={bottomDrag} role="separator" aria-orientation="horizontal" />
            <div className="panel">
              <div className="panel-tabs" role="tablist">
                {(['Packet trace', 'Messages', 'Communication', 'Security', 'Environment', 'Timing', 'Engine'] as BottomTab[]).map((name) => (
                  <button key={name} role="tab" aria-selected={bottomTab === name} onClick={() => setBottomTab(name)}>
                    {name}
                  </button>
                ))}
              </div>
              <div className="panel-body flush">
                {bottomTab === 'Packet trace' && <PacketTrace snapshot={snapshot} selection={selection} onSelect={setSelection} />}
                {bottomTab === 'Messages' && <MessageTable snapshot={snapshot} selection={selection} onSelect={setSelection} />}
                {bottomTab === 'Communication' && <EventLog entries={snapshot.log} categories={['communication']} />}
                {bottomTab === 'Security' && <EventLog entries={snapshot.log} categories={['security']} />}
                {bottomTab === 'Environment' && <EventLog entries={snapshot.log} categories={['environment']} />}
                {bottomTab === 'Timing' && <EventLog entries={snapshot.log} categories={['timing']} />}
                {bottomTab === 'Engine' && <EventLog entries={snapshot.log} categories={['engine', 'incident']} />}
              </div>
            </div>
          </>
        )}
      </div>

      <div className="statusbar" role="status">
        <span>
          <span className="dot" style={{ background: stream.connected ? 'var(--ok)' : 'var(--bad)' }} />
          Engine{' '}
          {stream.connected
            ? snapshot.running
              ? 'running'
              : finished
                ? 'finished'
                : 'paused'
            : 'DISCONNECTED — showing last received state, no extrapolation'}
        </span>
        <span>
          Sim time <span className="mono">{(snapshot.simTimeMs / 1000).toFixed(3)} s</span>
        </span>
        <span>
          Datasets:{' '}
          {datasets ? `${datasets.descriptors.filter((descriptor) => descriptor.status === 'Imported').length} imported / ${datasets.descriptors.length}` : '…'}
        </span>
        <span>Offline: no external requests</span>
        <span>Assessment: {stream.assessmentStatus}</span>
        {error && (
          <span style={{ color: 'var(--bad)', cursor: 'pointer' }} onClick={() => setError(null)} title="Click to dismiss">
            ⚠ {error}
          </span>
        )}
      </div>
    </div>
  );
}

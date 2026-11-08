import { useState } from 'react';
import { useLiveEvents } from './api/useLiveEvents.js';
import { useSearch } from './api/useSearch.js';
import LiveVideo from './components/LiveVideo.jsx';
import Panel from './components/Panel.jsx';
import SearchPanel from './components/SearchPanel.jsx';
import StatusBadge from './components/StatusBadge.jsx';
import StatusPanel from './components/StatusPanel.jsx';
import TabBar from './components/TabBar.jsx';
import Timeline from './components/Timeline.jsx';

const TABS = [
  { id: 'timeline', label: 'Timeline' },
  { id: 'search', label: 'Search' },
  { id: 'settings', label: 'Settings' },
];

// The dashboard's frame (D-054). The left column is always on the page, so the video will keep its
// connection while the tabs change. The right side shows the one selected tab.
export default function App() {
  const [activeTab, setActiveTab] = useState('timeline');
  const { connection, streamStatus, recentFrames, fps } = useLiveEvents();
  const search = useSearch(); // here so the form and its results survive a tab change (D-058)

  // While the socket is down the last state may be out of date, so the page does not repeat it.
  const streamState = connection === 'connected' && streamStatus ? streamStatus.state : 'unknown';

  return (
    <div className="app">
      <header className="app-header">
        <h1>BlindAssist dashboard</h1>
        <div className="badges" aria-live="polite">
          <StatusBadge label="Socket" value={connection} />
          <StatusBadge label="Stream" value={streamState} />
        </div>
      </header>

      <main className="layout">
        <div className="column">
          <Panel title="Live video">
            <LiveVideo streamState={streamState} />
          </Panel>
          <StatusPanel
            connection={connection}
            streamState={streamState}
            streamStatus={streamStatus}
            recentFrames={recentFrames}
            fps={fps}
          />
        </div>

        <div className="column">
          <TabBar tabs={TABS} activeId={activeTab} onSelect={setActiveTab} />
          {activeTab === 'timeline' && (
            <Timeline connection={connection} latestFrameId={recentFrames[0]?.frame_id} />
          )}
          {activeTab === 'search' && (
            <SearchPanel
              search={search}
              connection={connection}
              latestFrameId={recentFrames[0]?.frame_id}
            />
          )}
          {activeTab === 'settings' && (
            <Panel title="Settings">
              <p>Settings come in P5-T07.</p>
            </Panel>
          )}
        </div>
      </main>
    </div>
  );
}

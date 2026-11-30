import { useEffect, useState } from 'react';
import { Viewport } from './viewport/Viewport';
import { LeftPanel } from './ui/LeftPanel';
import { RightPanel } from './ui/RightPanel';
import { ActionBar, ProjectsDialog, Toasts, TopBar, useShortcuts } from './ui/Chrome';
import { useStore } from './store/useStore';
import { initPersistence } from './persistence/autosave';

const NARROW = '(max-width: 900px)';

export default function App() {
  const [ready, setReady] = useState(false);
  const leftOpen = useStore((s) => s.leftOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const join = useStore((s) => s.join);
  useShortcuts();

  useEffect(() => {
    // on tablets in portrait / phones start with the drawers closed
    if (window.matchMedia(NARROW).matches) useStore.setState({ leftOpen: false, rightOpen: false });
    void initPersistence().then(() => setReady(true));
  }, []);

  if (!ready) return <div className="loading">Loading Woodler…</div>;
  return (
    <div className={`app ${leftOpen ? 'left-open' : ''} ${rightOpen || join ? 'right-open' : ''}`}>
      <TopBar />
      <main>
        <LeftPanel />
        <div className="stage">
          <Viewport />
          <ActionBar />
        </div>
        <RightPanel />
      </main>
      <ProjectsDialog />
      <Toasts />
    </div>
  );
}

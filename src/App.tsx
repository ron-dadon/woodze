import { useEffect, useState } from 'react';
import { Viewport } from './viewport/Viewport';
import { Header, ToolRail, ViewportOverlays } from './ui/Workspace';
import { RightPanel } from './ui/RightPanel';
import { SidePanel } from './ui/SidePanels';
import { NewPartDialog } from './ui/NewPartDialog';
import { ProjectsPage } from './ui/ProjectsPage';
import { Toasts, UpdateBanner, useShortcuts } from './ui/Shell';
import { startUpdateCheck } from './ui/updateCheck';
import { useStore } from './store/useStore';
import { startRouting } from './ui/routing';
import { initPersistence } from './persistence/autosave';
import { announceUpdateReload } from './ui/staleBuild';

const NARROW = '(max-width: 900px)';

function Editor() {
  const rightOpen = useStore((s) => s.rightOpen);
  const join = useStore((s) => s.join);
  const make = useStore((s) => s.makeComponent);
  const leftPanel = useStore((s) => s.leftPanel);
  return (
    <div className={`editor ${rightOpen ? 'right-open' : ''} ${join ? 'joining' : ''} ${make ? 'making' : ''} ${leftPanel ? 'left-open' : ''}`}>
      <Header />
      <ToolRail />
      <main className="stage">
        <Viewport />
        <ViewportOverlays />
        <SidePanel />
        <Toasts inStage />
      </main>
      <RightPanel />
      <NewPartDialog />
    </div>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const screen = useStore((s) => s.screen);
  useShortcuts();

  useEffect(() => {
    // tablets in portrait / phones: the inspector starts as a closed drawer
    if (window.matchMedia(NARROW).matches) useStore.setState({ rightOpen: false });
    void initPersistence().then(() => {
      startRouting();
      setReady(true);
      announceUpdateReload();
      startUpdateCheck();
    });
  }, []);

  // on narrow screens, open the drawer when a flow needs it
  useEffect(
    () =>
      useStore.subscribe((s, prev) => {
        if (!window.matchMedia(NARROW).matches) return;
        // Mate and Make component pick by tapping the model: keep the sheet shut
        // (the flow bar at the bottom has Options / Apply / Cancel)
        if (s.join && !prev.join) useStore.setState({ rightOpen: true });
        else if ((s.makeComponent && !prev.makeComponent) || (s.mate && !prev.mate)) useStore.setState({ rightOpen: false });
        if ((!s.join && prev.join) || (!s.makeComponent && prev.makeComponent) || (!s.mate && prev.mate)) useStore.setState({ rightOpen: false });
      }),
    [],
  );

  if (!ready) return <div className="loading">Loading Woodze…</div>;
  return (
    <div className="app-shell">
      <UpdateBanner />
      <div className="app-screen">
        {screen === 'projects' ? (
          <>
            <ProjectsPage />
            <Toasts />
          </>
        ) : (
          <Editor />
        )}
      </div>
    </div>
  );
}

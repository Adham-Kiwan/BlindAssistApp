/**
 * The buttons that choose what the right side of the dashboard shows.
 * `aria-current` tells a screen reader which one is selected.
 * @param {{
 *   tabs: { id: string, label: string }[],
 *   activeId: string,
 *   onSelect: (id: string) => void,
 * }} props
 */
export default function TabBar({ tabs, activeId, onSelect }) {
  return (
    <nav className="tabs" aria-label="Dashboard sections">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-current={tab.id === activeId ? 'page' : undefined}
          onClick={() => onSelect(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}

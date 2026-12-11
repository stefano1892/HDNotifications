import type { JiraUser } from '../types';

export type View = 'home' | 'backoffice';

interface Props {
  view: View;
  onChange: (view: View) => void;
  user: JiraUser | null;
  userError: string | null;
  expiryWarning: string | null;
}

const items: { view: View; label: string; icon: string }[] = [
  { view: 'home', label: 'Home', icon: '🏠' },
  { view: 'backoffice', label: 'Backoffice', icon: '⚙️' },
];

export default function Sidebar({
  view,
  onChange,
  user,
  userError,
  expiryWarning,
}: Props) {
  return (
    <nav className="sidebar">
      <div className="sidebar-title">HD Notifications</div>

      <ul className="sidebar-menu">
        {items.map((item) => (
          <li key={item.view}>
            <button
              type="button"
              className={view === item.view ? 'active' : ''}
              onClick={() => onChange(item.view)}
            >
              <span className="icon">{item.icon}</span>
              {item.label}
            </button>
          </li>
        ))}
      </ul>

      {expiryWarning && (
        <button
          type="button"
          className="sidebar-warning"
          onClick={() => onChange('backoffice')}
          title="Aggiorna il token nel Backoffice"
        >
          ⚠️ {expiryWarning}
        </button>
      )}

      <div className="sidebar-footer">
        {userError ? (
          <span className="status-error" title={userError}>
            ● Jira non connesso
          </span>
        ) : user ? (
          <span className="status-ok" title={user.emailAddress}>
            ● {user.displayName}
          </span>
        ) : (
          <span>Connessione…</span>
        )}
      </div>
    </nav>
  );
}

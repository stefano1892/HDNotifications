import { useEffect, useState } from 'react';
import type { JiraUser } from './types';

export default function App() {
  const [user, setUser] = useState<JiraUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.api
      .getMyself()
      .then(setUser)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : String(err)),
      );
  }, []);

  return (
    <main>
      <h1>HD Notifications</h1>
      {error ? (
        <p>Errore di connessione a Jira: {error}</p>
      ) : user ? (
        <p>
          Connesso come <strong>{user.displayName}</strong>{' '}
          {`(${user.emailAddress})`}
        </p>
      ) : (
        <p>Connessione a Jira…</p>
      )}
    </main>
  );
}

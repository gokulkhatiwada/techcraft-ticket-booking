import { useHealth} from "./queries/useHealth.ts";

function App() {
  const { data: health, isPending, isError, error } = useHealth();
  if (isPending) return <p>Checking backend...</p>;
  if (isError) return <p>Backend is down: {error.message}</p>;
  return <>Backend is {health.status === 'ok' ? 'healthy' : 'down'}</>;
}

export default App

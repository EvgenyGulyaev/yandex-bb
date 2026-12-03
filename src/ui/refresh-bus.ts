type Listener = () => void;

const listeners = new Set<Listener>();

export function subscribeRefresh(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestRefresh(): void {
  for (const listener of [...listeners]) listener();
}

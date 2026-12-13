import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-500 text-slate-950 px-3 py-2 text-xs font-semibold shadow-lg">
      <WifiOff className="w-4 h-4" />
      <span>Modo sin conexión — Mostrando datos en caché</span>
    </div>
  );
}

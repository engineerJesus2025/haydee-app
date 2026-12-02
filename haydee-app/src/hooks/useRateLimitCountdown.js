import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';

export const useRateLimitCountdown = () => {
  const { activo, permanente, expiracionMs } = useSelector(s => s.rateLimit);
  const [, forceRender] = useState(0);

  useEffect(() => {
    if (!activo || permanente) return;
    const id = setInterval(() => forceRender(n => n + 1), 1000);
    return () => clearInterval(id);
  }, [activo, permanente]);

  const segundosRestantes =
    activo && !permanente && expiracionMs
      ? Math.max(0, Math.ceil((expiracionMs - Date.now()) / 1000))
      : 0;

  return { activo, permanente, segundosRestantes };
};
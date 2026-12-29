import { tools } from '@/core/utils/tools';
import { useEffect, useState } from 'react';

export const useIsDesktop = (): boolean => {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    void tools.isTauri().then(setDesktop);
  }, []);
  return desktop;
};

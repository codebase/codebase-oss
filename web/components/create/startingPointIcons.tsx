import {
  IconAppWindow,
  IconDeviceGamepad2,
  IconLayoutDashboard,
  IconShoppingBag,
  IconSparkles,
  IconWallet,
} from '@tabler/icons-react';
import type { CreateStartingPointIcon } from '@/lib/createDraft';

/** Icon keys live in lib/createDraft so that module stays framework-free.
 *  They resolve to components here, shared by the composer and its menu. */
export const STARTING_POINT_ICONS: Record<CreateStartingPointIcon, typeof IconAppWindow> = {
  spark: IconSparkles,
  app: IconAppWindow,
  wallet: IconWallet,
  game: IconDeviceGamepad2,
  dashboard: IconLayoutDashboard,
  store: IconShoppingBag,
};

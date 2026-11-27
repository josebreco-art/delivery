import React from 'react';
import { AppModule, AppReleaseInfo } from '../types.ts';

interface AppUpdateBannerProps {
  activeModule: AppModule;
  appRelease?: AppReleaseInfo;
  onAfterOtaRefresh?: () => Promise<void> | void;
}

export const AppUpdateBanner: React.FC<AppUpdateBannerProps> = () => null;

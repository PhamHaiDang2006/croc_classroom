import { endpoints } from '@croc-classroom/shared';
import type { RouteModule } from '../app.js';
import { registerEndpoint } from '../http/route.js';
import type { MonitoringService } from './service.js';

export function monitoringRoutes(service: MonitoringService): RouteModule {
  return (app, deps) => {
    registerEndpoint(
      app,
      endpoints.operatorMonitor,
      async ({ query }) => service.getMonitor(query.historyOffset),
      deps,
    );
  };
}

import { inject } from "@angular/core";
import { CanActivateFn, Router } from "@angular/router";
import { AccessPolicyService } from "../access/access-policy.service";
import { DrivingModuleAvailabilityService } from "../access/driving-module-availability.service";

/** Always reads the backend on navigation, not a cached administration setting. */
export const drivingModuleGuard: CanActivateFn = async () => {
  const availability = inject(DrivingModuleAvailabilityService);
  const router = inject(Router);
  const access = inject(AccessPolicyService);
  const allowed = await availability.check();
  return allowed ? true : router.createUrlTree([access.defaultPath()]);
};

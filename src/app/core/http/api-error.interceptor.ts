import { BillingFeedback } from "../../features/billing/billing-feedback";
import { inject } from "@angular/core";
import { OnboardingFeedbackService } from "../administration/onboarding-feedback.service";
import { HttpErrorResponse, HttpInterceptorFn } from "@angular/common/http";
import { throwError } from "rxjs";
import { catchError } from "rxjs/operators";
import { apiErrorCode } from "../errors/api-error-code";

export interface PedagoraApiError {
  code: string;
  status: number;
  traceId?: string;
  errors?: Record<string, string[]>;
  original: HttpErrorResponse;
}

export const apiErrorInterceptor: HttpInterceptorFn = (request, next) => {
  const billing = inject(BillingFeedback);
  const feedback = inject(OnboardingFeedbackService);
  const scope = feedback.scope();
  return next(request).pipe(
    catchError((error: HttpErrorResponse) => {
      const body =
        error.error && typeof error.error === "object" ? error.error : {};
      const normalized: PedagoraApiError = {
        code: apiErrorCode(error) || (error.status === 0
          ? "NETWORK_UNAVAILABLE"
          : "UNEXPECTED_ERROR"),
        status: error.status,
        traceId: typeof body.traceId === "string" ? body.traceId : undefined,
        errors: body.errors,
        original: error,
      };
      if (normalized.code.startsWith("BILLING_QUOTA") || normalized.code === "BILLING_UPGRADE_REQUIRED")
        billing.issue.set(normalized.code);
      if (normalized.code === "ORGANIZATION_ONBOARDING_REQUIRED") feedback.reject(scope);
      return throwError(() => normalized);
    }),
  );
};

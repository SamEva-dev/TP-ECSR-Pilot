import billingCopy from "../billing/billing.json";
import { PublicLanguageSwitchComponent } from "../../shared/ui/public-language-switch.component";
import { registrationErrorKey } from "./registration-error";
import { safeAuthGateLandingUrl } from '@itech-core/authgate';
import { safeReturnUrl } from "../../core/auth-contract/auth-return-url";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { ActivatedRoute, Router, RouterLink } from "@angular/router";
import { catchError, firstValueFrom, map, merge, of, startWith, Subject, switchMap, tap, timeout, timer } from "rxjs";
import { readPasswordEvaluation, passwordCriterionTranslation, type AuthGatePasswordEvaluation } from "./server-password-evaluation";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";
import type { UserRole } from "../../core/models/app.models";
import {
  AuthGateService,
  type AuthGateLoginResponse,
  type AuthGateRegistrationResponse,
} from "../../core/session/auth-gate.service";
import { AuthTokenStore } from "../../core/session/auth-token.store";
import { SessionService } from "../../core/session/session.service";
import { PublishedBrandingService } from "../../core/branding/published-branding.service";
import { environment } from "../../environments/environment";
import { OidcApplicationSessionService } from "../../core/oidc/oidc-application-session.service";

type DemoProfile = {
  role: UserRole;
  titleKey: string;
  descriptionKey: string;
  email: string;
  password: string;
};

@Component({
  selector: "app-auth",
  imports: [PublicLanguageSwitchComponent, ReactiveFormsModule, TranslatePipe, RouterLink],
  templateUrl: "./auth.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuthComponent {
  readonly ssoEnabled = environment.authMode === 'oidc';

  async signInSso(): Promise<void> {
    if (this.loading() || !this.ssoEnabled) return;
    this.submitted.set(false);
    this.loading.set(true);
    this.error.set("");
    this.message.set("");
    try {
      // Revoke only a legacy application session, never the central SSO cookie.
      if (!this.tokens.isOidc() && this.tokens.accessToken()) {
        await firstValueFrom(this.authGate.revokeSession());
      }
      this.session.disconnect();
      this.pendingMfaToken = "";
      this.pendingCurrentPassword = "";
      this.loginForm.controls.password.reset();
      const hint = this.loginForm.controls.email.valid ? this.loginForm.controls.email.value : undefined;
      await this.oidc.begin(safeAuthGateLandingUrl(this.route.snapshot.queryParamMap.get("returnUrl"), "/accueil"), hint);
    } catch (e) {
      this.error.set(this.backendMessage(e));
    } finally { this.loading.set(false); }
  }

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly authGate = inject(AuthGateService);
  private readonly oidc = inject(OidcApplicationSessionService);
  private readonly tokens = inject(AuthTokenStore);
  private readonly session = inject(SessionService);
  private readonly translate = inject(TranslateService);
  readonly publishedBranding = inject(PublishedBrandingService);
  readonly publishedTheme = this.publishedBranding.configuration;
  readonly publishedLogo = computed(() => this.publishedBranding.assetUrl(this.publishedTheme()?.logoAssetId));
  readonly publishedBackground = computed(() => this.publishedBranding.assetUrl(this.publishedTheme()?.backgroundAssetId));

  constructor() {
    // Subscribe only on the registration screen; cleanup cancels in-flight checks.
    effect(onCleanup => {
      if (!this.isRegister()) return;
      const control = this.registerForm.controls.password;
      const subscription = merge(control.valueChanges, this.passwordRetry.pipe(map(() => control.value))).pipe(
        startWith(control.value),
        tap(() => { this.passwordEvaluation.set(null); this.passwordCheckState.set("pending"); }),
        // Cancel immediately on input, including during the debounce window.
        switchMap(password => timer(password ? 500 : 0).pipe(
          switchMap(() => this.authGate.validatePassword(password, "registration").pipe(timeout(10000))),
          map(readPasswordEvaluation),
          map(result => ({ result, state: "ready" as const })),
          catchError((error: { status?: number }) => of({ result: null, state: error?.status === 429 ? "limited" as const : "unavailable" as const })),
        )),
      ).subscribe(({result, state}) => {
        this.passwordEvaluation.set(result);
        this.passwordCheckState.set(state);
      });
      onCleanup(() => subscription.unsubscribe());
    });
    // Resolve the published theme whenever the login URL changes.
    // The public endpoint currently accepts organization GUIDs only.
    this.route.queryParamMap.subscribe(params => {
      void this.publishedBranding.load(params.get("org"));
    });
  }


  readonly demoLoginEnabled = environment.demoLoginEnabled;
  readonly mode = signal<"login" | "register">(
    this.route.snapshot.data["mode"] === "register" ? "register" : "login",
  );
  readonly isRegister = computed(() => this.mode() === "register");

  readonly loginStep = signal<"email" | "password" | "mfa" | "password-change">(
    "email",
  );
  readonly loading = signal(false);
  readonly message = signal("");
  readonly error = signal(this.route.snapshot.queryParamMap.get("sessionExpired") === "1"
    ? this.translate.instant("auth.errors.AUTHGATE_SESSION_EXPIRED")
    : this.route.snapshot.queryParamMap.get("workspaceAccessDenied") === "1"
    ? this.translate.instant("workspaceAccessSync.denied")
    : this.route.snapshot.queryParamMap.get("legacyContextUnavailable") === "1"
      ? this.translate.instant("oidcShared.legacyContextUnavailable") : "");
  readonly showPassword = signal(false);
  readonly showConfirmPassword = signal(false);
  readonly submitted = signal(false);
  readonly passwordEvaluation = signal<AuthGatePasswordEvaluation | null>(null);
  readonly passwordCheckState = signal<"pending" | "ready" | "limited" | "unavailable">("pending");
  readonly passwordAccepted = computed(() => this.passwordCheckState() === "ready" && this.passwordEvaluation()?.isValid === true);
  readonly passwordCriterionTranslation = passwordCriterionTranslation;
  private readonly passwordRetry = new Subject<void>();

  retryPasswordValidation(): void {
    if (this.passwordCheckState() !== "pending") this.passwordRetry.next();
  }

  private pendingMfaToken = "";
  private pendingCurrentPassword = "";

  readonly demoProfiles: readonly DemoProfile[] = [
    {
      role: "direction",
      titleKey: "auth.demoProfiles.direction.title",
      descriptionKey: "auth.demoProfiles.direction.description",
      email: "",
      password: "",
    },
    {
      role: "formateur",
      titleKey: "auth.demoProfiles.trainer.title",
      descriptionKey: "auth.demoProfiles.trainer.description",
      email: "",
      password: "",
    },
    {
      role: "stagiaire",
      titleKey: "auth.demoProfiles.student.title",
      descriptionKey: "auth.demoProfiles.student.description",
      email: "",
      password: "",
    },
    {
      role: "secretariat",
      titleKey: "auth.demoProfiles.secretariat.title",
      descriptionKey: "auth.demoProfiles.secretariat.description",
      email: "",
      password: "",
    },
    {
      role: "jury",
      titleKey: "auth.demoProfiles.jury.title",
      descriptionKey: "auth.demoProfiles.jury.description",
      email: "",
      password: "",
    },
  ];

  readonly selectedDemoRole = signal<UserRole>("direction");
  readonly demoMfaRequired = signal(false);
  readonly demoMfaCode = new FormControl("", { nonNullable: true });

  readonly demoLoginForm = new FormGroup({
    email: new FormControl(this.demoProfiles[0].email, {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl(this.demoProfiles[0].password, {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  readonly loginForm = new FormGroup({
    email: new FormControl(
      this.route.snapshot.queryParamMap.get("email") ?? "",
      {
        nonNullable: true,
        validators: [Validators.required, Validators.email],
      },
    ),
    password: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    rememberMe: new FormControl(true, { nonNullable: true }),
  });

  readonly registerForm = new FormGroup({
    organisation: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    firstName: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    lastName: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    phone: new FormControl("", { nonNullable: true }),
    email: new FormControl(
      this.route.snapshot.queryParamMap.get("email") ?? "",
      {
        nonNullable: true,
        validators: [Validators.required, Validators.email],
      },
    ),
    password: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
    confirmPassword: new FormControl("", {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  selectDemoProfile(profile: DemoProfile): void {
    this.demoMfaRequired.set(false);
    this.demoMfaCode.reset();
    this.selectedDemoRole.set(profile.role);
    this.demoLoginForm.setValue({
      email: profile.email,
      password: profile.password,
    });
    this.submitted.set(false);
  }

  private signInRedirect(): string {
    const fallback = this.session.role() === 'jury' ? '/jury' : '/accueil';
    return safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), fallback, [
      '/connexion', '/register', '/change-password', '/choisir-espace',
    ]);
  }

  // A valid AuthGate identity token may precede organization selection.
  // This check is ONLY for navigation, never for granting business permissions.
  private needsOrganizationSelection(accessToken: string): boolean {
    try {
      const encoded = accessToken.split(".")[1];
      if (!encoded) return false;
      const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))) as {
        sub?: unknown; exp?: unknown; org_id?: unknown; organization_id?: unknown;
      };
      return typeof payload.sub === "string" &&
        typeof payload.exp === "number" && payload.exp * 1000 > Date.now() &&
        !(typeof payload.org_id === "string" && payload.org_id.trim()) &&
        !(typeof payload.organization_id === "string" && payload.organization_id.trim());
    } catch {
      return false;
    }
  }

  private async completeLogin(accessToken: string): Promise<void> {
    // Block business navigation while discovering or selecting the legacy workspace.
    this.tokens.requireWorkspaceSelection();
    if (this.needsOrganizationSelection(accessToken)) {
      // AuthGateService.login() already stores the identity JWT. It is only
      // usable for AuthGate context discovery/selection, not Pedagora APIs.
      this.session.disconnect();
      const destination = this.signInRedirect();
      await this.router.navigate(["/choisir-espace"], {
        queryParams: { returnUrl: destination }, replaceUrl: true,
      });
      return;
    }
    this.session.connectAuthenticatedToken(accessToken);
    if (!this.session.hasValidToken()) {
      this.tokens.clear();
      this.session.disconnect();
      this.error.set('Connexion AuthGate acceptée, mais le jeton de contexte est invalide.');
      return;
    }
    await this.router.navigateByUrl(await this.postLoginDestination());
  }

  private async postLoginDestination(): Promise<string> {
    const destination = this.signInRedirect();
    try {
      const response = await firstValueFrom(this.authGate.listContexts());
      if ((response.memberships?.length ?? 0) > 1) {
        return `/choisir-espace?returnUrl=${encodeURIComponent(destination)}`;
      }
    } catch {
      // The current token still defines the server-verified authorization context.
    }
    // The existing single-context / discovery-failure behavior is preserved.
    this.tokens.completeWorkspaceSelection();
    return destination;
  }

  async submitDemoLogin(): Promise<void> {
    this.submitted.set(true);
    this.error.set("");
    this.message.set("");

    if (this.demoMfaRequired()) {
      if (!/^\d{6}$/.test(this.demoMfaCode.value.trim())) {
        this.error.set(this.translate.instant("auth.errors.loginFailed"));
        return;
      }
    } else if (this.demoLoginForm.invalid) {
      this.demoLoginForm.markAllAsTouched();
      return;
    }

    const credentials = this.demoLoginForm.getRawValue();
    this.loading.set(true);

    try {
      if (!this.demoMfaRequired()) {
        await this.oidc.prepareLegacyLogin();
        this.session.disconnect();
      }
      const result = this.demoMfaRequired()
        ? await firstValueFrom(this.authGate.verifyMfa({
            mfaToken: this.pendingMfaToken,
            code: this.demoMfaCode.value.trim(),
            deviceFingerprint: this.deviceFingerprint(),
          }, true))
        : await firstValueFrom(this.authGate.login({
            email: credentials.email,
            password: credentials.password,
            rememberMe: true,
            deviceFingerprint: this.deviceFingerprint(),
          }));

      if (result.requiresMfa) {
        if (!result.mfaToken) throw new Error("AUTH_MFA_CHALLENGE_MISSING");
        this.pendingMfaToken = result.mfaToken;
        this.demoMfaRequired.set(true);
        this.demoMfaCode.reset();
        this.demoLoginForm.controls.password.reset();
        return;
      }

      if (!result.accessToken || result.passwordChangeRequired) {
        // No privileged session is established for an incomplete authentication step.
        this.error.set(this.translate.instant("auth.errors.loginFailed"));
        return;
      }

      // Demo mode uses a REAL AuthGate token and the REAL Pedagora APIs.
      // Role cards are illustrative only: credentials must be entered for a real AuthGate account.
      this.pendingMfaToken = "";
      this.demoMfaRequired.set(false);
      this.demoMfaCode.reset();
      await this.completeLogin(result.accessToken);
    } catch (e) {
      this.error.set(this.backendMessage(e));
    } finally {
      this.loading.set(false);
    }
  }

  simulateDemoRegister(): void {
    this.error.set("");
    this.message.set(this.translate.instant("auth.demoRegistrationDisabled"));
  }

  async submitLogin(): Promise<void> {
    if (this.loading()) return;
    this.submitted.set(true);
    this.error.set("");
    this.message.set("");

    const emailControl = this.loginForm.controls.email;
    if (emailControl.invalid) {
      emailControl.markAsTouched();
      return;
    }

    const email = emailControl.value.trim().toLowerCase();
    const step = this.loginStep();

    if (step === "email") {
      this.loading.set(true);
      try {
        const result = await firstValueFrom(this.authGate.prelogin(email));

        if (result.nextStep === "EmailConfirmationRequired") {
          await this.router.navigate(["/confirmation-email"], { queryParams: { email } });
          return;
        }

        if (result.nextStep === "ProvisioningPending") {
          await this.router.navigate(["/confirmation-email"], { queryParams: { email, provisioning: "1" } });
          return;
        }

        if (result.nextStep === "Password") {
          // Explicit classic choice. AuthGate still owns account eligibility and MFA.
          if (!this.tokens.isOidc() && this.tokens.accessToken()) await firstValueFrom(this.authGate.revokeSession());
          await this.oidc.prepareLegacyLogin();
          this.session.disconnect();
          this.loginStep.set("password");
          this.submitted.set(false);
          return;
        }

        if (result.nextStep === "PartielRegisterApplication") {
          if (environment.authMode === "oidc") {
            // Must authenticate the existing AuthGate identity before any app enrollment.
            if (!this.tokens.isOidc() && this.tokens.accessToken()) await firstValueFrom(this.authGate.revokeSession());
            this.session.disconnect();
            await this.oidc.begin("/register?mode=partial", email);
          } else {
            // No password-less registration for an identity not authenticated by OIDC.
            this.error.set("Un compte AuthGate existe. Connectez-vous à cette identité avant de rejoindre PedaPilot.");
          }
          return;
        }

        if (
          result.nextStep === "Register" ||
          result.nextStep === "RegisterApplication"
        ) {
          await this.router.navigate(["/register"], {
            queryParams: { email },
          });
          return;
        }

        this.error.set(
          result.error ||
            this.translate.instant("auth.errors.preloginUnavailable"),
        );
      } catch (e) {
        this.error.set(this.backendMessage(e));
      } finally {
        this.loading.set(false);
      }
      return;
    }

    const passwordControl = this.loginForm.controls.password;
    if (passwordControl.invalid) {
      passwordControl.markAsTouched();
      return;
    }

    this.loading.set(true);
    try {
      if (step === "mfa") {
        const code = passwordControl.value.trim();
        if (!/^\d{6}$/.test(code) || !this.pendingMfaToken) {
          this.error.set(this.translate.instant("auth.errors.invalidMfaCode"));
          return;
        }

        const result = await firstValueFrom(
          this.authGate.verifyMfa(
            {
              mfaToken: this.pendingMfaToken,
              code,
              rememberDevice: this.loginForm.controls.rememberMe.value,
              deviceFingerprint: this.deviceFingerprint(),
            },
            this.loginForm.controls.rememberMe.value,
          ),
        );
        await this.handleAuthenticatedLogin(
          result,
          this.pendingCurrentPassword,
        );
        return;
      }

      if (step === "password-change") {
        const newPassword = passwordControl.value;
        if (newPassword.length < 8 || !this.pendingCurrentPassword) {
          this.error.set(
            this.translate.instant("auth.errors.passwordTooShort"),
          );
          return;
        }

        const result = await firstValueFrom(
          this.authGate.changePassword(
            this.pendingCurrentPassword,
            newPassword,
            this.loginForm.controls.rememberMe.value,
          ),
        );
        this.pendingCurrentPassword = "";
        this.pendingMfaToken = "";
      await this.completeLogin(result.accessToken);
        return;
      }

      const currentPassword = passwordControl.value;
      const result = await firstValueFrom(
        this.authGate.login({
          email,
          password: currentPassword,
          rememberMe: this.loginForm.controls.rememberMe.value,
          deviceFingerprint: this.deviceFingerprint(),
        }),
      );

      if (result.requiresMfa) {
        this.pendingMfaToken = result.mfaToken ?? "";
        this.pendingCurrentPassword = currentPassword;
        if (!this.pendingMfaToken) {
          this.error.set(this.translate.instant("auth.errors.loginFailed"));
          return;
        }
        passwordControl.reset();
        this.loginStep.set("mfa");
        this.message.set(this.translate.instant("auth.mfaPrompt"));
        this.submitted.set(false);
        return;
      }

      await this.handleAuthenticatedLogin(result, currentPassword);
    } catch (e) {
      this.error.set(this.backendMessage(e));
    } finally {
      this.loading.set(false);
    }
  }

  private async handleAuthenticatedLogin(
    result: AuthGateLoginResponse,
    currentPassword: string,
  ): Promise<void> {
    if (!result.accessToken) {
      this.error.set(this.translate.instant("auth.errors.loginFailed"));
      return;
    }

    if (result.passwordChangeRequired) {
      this.pendingCurrentPassword = currentPassword;
      this.pendingMfaToken = "";
      this.loginForm.controls.password.reset();
      this.loginStep.set("password-change");
      this.message.set(this.translate.instant("auth.passwordChangePrompt"));
      this.submitted.set(false);
      return;
    }

    this.pendingCurrentPassword = "";
    this.pendingMfaToken = "";
      await this.completeLogin(result.accessToken);
  }

  readonly choice = computed(()=>{
    const plan=this.route.snapshot.queryParamMap.get("plan");
    const cycle=this.route.snapshot.queryParamMap.get("cycle")==="year"?"year":"month";
    if(plan!=="free" && plan!=="standard" && plan!=="business" && plan!=="enterprise")return null;
    const t=billingCopy[this.translate.locale()];
    return {plan,cycle,label:t.selected+" · "+t.names[plan]+(plan==="free"?"":" · "+t[cycle])};
  });
  private billingReturn() {
    const selection=this.choice();
    return selection && selection.plan!=="free"
      ? {returnUrl:"/abonnement?plan="+selection.plan+"&cycle="+selection.cycle} : {};
  }

  async submitRegister(): Promise<void> {
    if (this.loading()) return;
    this.submitted.set(true);
    this.error.set("");
    this.message.set("");

    if (
      this.registerForm.invalid ||
      !this.passwordAccepted() ||
      this.registerForm.controls.password.value !==
        this.registerForm.controls.confirmPassword.value
    ) {
      this.registerForm.markAllAsTouched();
      return;
    }

    const v = this.registerForm.getRawValue();
    this.loading.set(true);

    try {
      const result = await firstValueFrom(
        this.authGate.registerOrganization({
          registrationChoice: this.choice() && this.choice()?.plan!=="free" ?
            this.choice()?.plan+"."+this.choice()?.cycle : undefined,
          email: v.email,
          password: v.password,
          organizationName: v.organisation,
          firstName: v.firstName,
          lastName: v.lastName,
          phone: v.phone || null,
        }),
      );

      this.registerForm.controls.password.reset();
      this.registerForm.controls.confirmPassword.reset();
      await this.handleRegistrationResult(result);
    } catch (e) {
      this.error.set(this.translate.instant(registrationErrorKey(e)));
    } finally {
      this.loading.set(false);
    }
  }

  openRegister(): void {
    this.submitted.set(false);
    this.error.set("");

    if (this.demoLoginEnabled) {
      this.simulateDemoRegister();
      return;
    }

    this.mode.set("register");
    void this.router.navigate(["/register"], {
      queryParams: {
        email: this.loginForm.controls.email.value || undefined,
      },
    });
  }

  openLogin(): void {
    this.submitted.set(false);
    this.error.set("");
    this.loginStep.set("email");
    this.registerForm.controls.password.reset();
    this.registerForm.controls.confirmPassword.reset();
    this.passwordEvaluation.set(null);
    this.passwordCheckState.set("pending");
    this.mode.set("login");
    void this.router.navigate(["/connexion"], {
      queryParams: {
        email: this.registerForm.controls.email.value || undefined, ...this.billingReturn(),
      },
    });
  }

  changeLoginEmail(): void {
    this.submitted.set(false);
    this.loginStep.set("email");
    this.loginForm.controls.password.reset();
    this.pendingMfaToken = "";
    this.pendingCurrentPassword = "";
    this.authGate.logout();
    this.session.disconnect();
    this.error.set("");
    this.message.set("");
  }

  togglePassword(): void {
    this.showPassword.update((v) => !v);
  }

  toggleConfirmPassword(): void {
    this.showConfirmPassword.update((v) => !v);
  }

  // Referenced by the existing registration template. Keep this guard in
  // sync with the error returned by AuthGate for an existing account.
  showExistingAccountHint(): boolean {
    if (!this.isRegister()) return false;
    const message = this.error().trim().toLowerCase();
    return /invalid email or password|already exists|already registered|compte existant|d[eé]j[aà] (?:un compte|inscrit)/i.test(message);
  }

  passwordMismatch(): boolean {
    return (
      this.registerForm.controls.confirmPassword.touched &&
      this.registerForm.controls.password.value !==
        this.registerForm.controls.confirmPassword.value
    );
  }

  private async handleRegistrationResult(
    result: AuthGateRegistrationResponse,
  ): Promise<void> {
    const status = (result.status ?? "").trim().toLowerCase();

    if (result.accessToken) {
      // Registration establishes the account, not the browser session.
      // Always require an explicit login, even when email confirmation is disabled.
      this.tokens.clear();
      this.session.disconnect();
      this.loginStep.set("email");
      this.pendingCurrentPassword = "";
      this.pendingMfaToken = "";
      await this.router.navigate(["/connexion"], {
        queryParams: { email: result.email, ...this.billingReturn(), registered: "1" },
      });
      return;
    }

    if (status === "application_added") {
      this.message.set(
        result.message || this.translate.instant("auth.applicationAdded"),
      );
      await this.router.navigate(["/connexion"], {
        queryParams: { email: result.email, ...this.billingReturn(), applicationAdded: "1" },
      });
      return;
    }

    if (status === "pending_email_confirmation") {
      // AuthGate has sent a confirmation email; do not send the user to prelogin.
      await this.router.navigate(["/confirmation-email"], {
        queryParams: { email: result.email },
      });
      return;
    }

    // Other asynchronous provisioning states do not imply email confirmation.
    this.message.set(
      result.message || this.translate.instant("auth.registrationPending"),
    );
    await this.router.navigate(["/connexion"], {
      queryParams: { email: result.email },
    });
  }

  private backendMessage(error: unknown): string {
    const e = error as {
      error?: unknown;
      message?: string;
      status?: number;
    };

    const body = e?.error as
      | string
      | { error?: string; message?: string; title?: string; code?: string }
      | undefined;

    if (typeof body === "string" && body.trim()) return body;
    if (body && typeof body === "object") {
      if (typeof body.message === "string" && body.message.trim())
        return body.message;
      if (typeof body.error === "string" && body.error.trim())
        return body.error;
      if (typeof body.title === "string" && body.title.trim())
        return body.title;
      if (typeof body.code === "string" && body.code.trim()) {
        const key = `backendErrors.${body.code}`;
        const translated = this.translate.instant(key);
        if (translated !== key) return translated;
      }
    }

    if (e?.status === 401) {
      return this.translate.instant("auth.errors.invalidCredentials");
    }
    // Only use the existing-account hint for explicit registration conflicts.
    // Do not infer account existence from an arbitrary 400 response.
    const responseText = [typeof body === "string" ? body : "",
      typeof body === "object" && body ? JSON.stringify(body) : ""].join(" ");
    if (this.isRegister() && (e?.status === 409 || e?.status === 400) &&
        /already.?exists|already.?registered|email.?taken|user.?exists|account.?exists|compte.?existant|d[eé]j[aà].?inscrit|DUPLICATE_(?:USER|EMAIL)|USER_ALREADY_EXISTS|EMAIL_ALREADY_EXISTS/i.test(responseText)) {
      return this.translate.instant("auth.errors.accountExists");
    }
    return this.translate.instant("auth.errors.technical");
  }

  private deviceFingerprint(): string {
    if (typeof navigator === "undefined") return "unknown";
    try {
      return btoa(navigator.userAgent);
    } catch {
      return navigator.userAgent;
    }
  }
}

import { DOCUMENT } from "@angular/common";
import { Meta, Title } from "@angular/platform-browser";
import { BillingComponent } from "../billing/billing.component";

import labels from "../billing/billing.json";
import { ChangeDetectionStrategy, Component, computed, inject, signal, effect, DestroyRef } from "@angular/core";
import { RouterLink } from "@angular/router";
import { TranslateService } from "../../core/i18n/translate.service";
import { VisitorPreferences } from "./visitor-preferences";
import copy from "./landing.json";
import videoManifest from "./landing-videos.json";

@Component({
  selector: "app-landing",
  imports: [RouterLink, BillingComponent],
  templateUrl: "./landing.component.html",
  styleUrl: "./landing.component.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingComponent {
  readonly language = inject(TranslateService);
  readonly t = computed(() => copy[this.language.locale()]);
  // Only publish paths for videos that have actually been deployed.
  readonly videoSources = computed(() => videoManifest[this.language.locale()]);
  readonly images = ["auto", "moto", "lourd"];
  readonly ecsr = "https://www.francecompetences.fr/recherche/rncp/41862/";
  readonly dea = "https://www.francecompetences.fr/recherche/rncp/36542/";

  readonly pricing = computed(() => labels[this.language.locale()].pricing);
  readonly prefs = new VisitorPreferences();
  readonly showNotice = signal(!this.prefs.decided);
  readonly opened = signal(this.prefs.paths);
  readonly status = signal<"ok" | "error" | null>(null);
  readonly year = new Date().getFullYear();

  private readonly document = inject(DOCUMENT);
  private readonly meta = inject(Meta);
  private readonly pageTitle = inject(Title);
  private readonly destroy = inject(DestroyRef);

  constructor() {
    const previousTitle = this.pageTitle.getTitle();
    const keys = ['name="description"', 'property="og:title"', 'property="og:description"', 'property="og:url"'];
    const previous = keys.map(key => this.meta.getTag(key)?.content ?? null);
    const canonical = this.document.createElement("link");
    canonical.rel = "canonical";
    canonical.href = "https://pedapilot.com/";
    const isProduction = this.document.location.origin === "https://pedapilot.com";
    if (isProduction) this.document.head.appendChild(canonical);
    effect(() => {
      const seo = this.t().seo;
      this.pageTitle.setTitle(seo.title);
      this.meta.updateTag({name: "description", content: seo.description});
      this.meta.updateTag({property: "og:title", content: seo.title});
      this.meta.updateTag({property: "og:description", content: seo.description});
      if (isProduction) this.meta.updateTag({property: "og:url", content: canonical.href});
    });
    this.destroy.onDestroy(() => {
      canonical.remove();
      this.pageTitle.setTitle(previousTitle);
      keys.forEach((key, index) => {
        const tag = this.meta.getTag(key);
        if (previous[index] === null) this.meta.removeTag(key);
        else if (tag) tag.content = previous[index]!;
      });
    });
  }

  configure(panel: HTMLDialogElement, option: HTMLInputElement): void {
    this.prefs.refresh();
    option.checked = this.prefs.enabled;
    panel.showModal();
  }

  choose(remember: boolean, panel: HTMLDialogElement): void {
    this.prefs.save(remember, this.opened());
    this.showNotice.set(false);
    this.status.set(this.prefs.failed ? "error" : "ok");
    if (panel.open) panel.close();
  }

  trackPath(index: number, open: boolean): void {
    if (this.opened().includes(index) === open) return;
    this.opened.update(ids => open ? [...ids, index] : ids.filter(id => id !== index));
    this.prefs.record(this.opened());
    if (this.prefs.failed) this.status.set("error");
  }

  goToPath(index: number, section: HTMLElement): void {
    this.trackPath(index, true);
    section.querySelectorAll("details")[index]?.scrollIntoView({block: "center"});
  }

  switchLanguage(): void {
    this.language.setLocale(this.language.locale() === "fr" ? "en" : "fr");
  }
}

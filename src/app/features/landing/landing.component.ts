import { BillingComponent } from "../billing/billing.component";

import labels from "../billing/billing.json";
import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { TranslateService } from "../../core/i18n/translate.service";
import { VisitorPreferences } from "./visitor-preferences";
import copy from "./landing.json";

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
  readonly images = ["auto", "moto", "lourd"];
  readonly ecsr = "https://www.francecompetences.fr/recherche/rncp/41862/";
  readonly dea = "https://www.francecompetences.fr/recherche/rncp/36542/";

  readonly pricing = computed(() => labels[this.language.locale()].pricing);
  readonly prefs = new VisitorPreferences();
  readonly showNotice = signal(!this.prefs.decided);
  readonly opened = signal(this.prefs.paths);
  readonly status = signal<"ok" | "error" | null>(null);
  readonly year = new Date().getFullYear();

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

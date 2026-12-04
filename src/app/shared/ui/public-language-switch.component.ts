import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { TranslatePipe } from "../../core/i18n/translate.pipe";
import { TranslateService } from "../../core/i18n/translate.service";

@Component({
  selector: "app-public-language-switch",
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mb-5 flex justify-end">
      <div role="group" [attr.aria-label]="'common.language' | t"
           class="inline-flex items-center gap-1 rounded-lg border border-[#d7dde6] bg-white p-1 text-sm text-[#102847]">
        <i class="ph ph-globe mx-2 text-lg" aria-hidden="true"></i>
        <button type="button" lang="fr" aria-label="Français" [attr.aria-pressed]="translate.locale() === 'fr'"
                (click)="translate.setLocale('fr')"
                class="min-h-10 rounded-md px-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#285f9e]"
                [class.bg-blue-100]="translate.locale() === 'fr'">FR</button>
        <button type="button" lang="en" aria-label="English" [attr.aria-pressed]="translate.locale() === 'en'"
                (click)="translate.setLocale('en')"
                class="min-h-10 rounded-md px-3 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#285f9e]"
                [class.bg-blue-100]="translate.locale() === 'en'">EN</button>
      </div>
    </div>
  `,
})
export class PublicLanguageSwitchComponent {
  readonly translate = inject(TranslateService);
}

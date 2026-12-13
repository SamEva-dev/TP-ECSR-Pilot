import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, inject, viewChild } from "@angular/core";
import { ConfirmationService } from "../../core/confirmation/confirmation.service";
import { TranslatePipe } from "../../core/i18n/translate.pipe";

@Component({
  selector: "app-confirmation-dialog",
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: "./confirmation-dialog.component.html",
  styles: [`
    dialog { margin: auto; padding: 0; border: 0; width: min(440px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); overflow: auto; border-radius: 20px; background: var(--ecsr-card); color: var(--ecsr-text); box-shadow: 0 24px 80px #0f172a45; }
    dialog::backdrop { background: #0f172a80; backdrop-filter: blur(2px); }
    button:focus-visible { outline: 2px solid #2563eb; outline-offset: 3px; }
    :host-context(.dark) dialog { background: #1e293b; color: #f1f5f9; }
  `],
})
export class ConfirmationDialogComponent {
  readonly confirmation = inject(ConfirmationService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>("dialog");
  constructor() {
    afterRenderEffect(() => {
      const request = this.confirmation.current();
      const element = this.dialog()?.nativeElement;
      if (!element) return;
      if (request && !element.open) {
        try { element.showModal(); } catch { this.confirmation.finish(false); }
      } else if (!request && element.open) element.close();
    });
  }
  cancel(event: Event): void { event.preventDefault(); this.confirmation.finish(false); }
}

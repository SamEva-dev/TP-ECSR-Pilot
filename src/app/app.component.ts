import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { ConfirmationDialogComponent } from "./shared/ui/confirmation-dialog.component";
import { RouterOutlet } from "@angular/router";
import { TranslateService } from "./core/i18n/translate.service";

@Component({
  selector: "app-root",
  imports: [RouterOutlet, ConfirmationDialogComponent],
  template: "<router-outlet /><app-confirmation-dialog />",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  // Instantiation at app startup initializes <html lang="…"> from the saved locale.
  private readonly translate = inject(TranslateService);
}

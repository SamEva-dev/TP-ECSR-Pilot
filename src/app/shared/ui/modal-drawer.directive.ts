import { Directive, ElementRef, OnDestroy, afterNextRender, inject } from "@angular/core";

/** Native modal top layer: independent of ancestor stacking contexts and overflow. */
@Directive({ selector: "dialog[appModalDrawer]" })
export class ModalDrawerDirective implements OnDestroy {
  private readonly dialog = inject<ElementRef<HTMLDialogElement>>(ElementRef).nativeElement;
  constructor() {
    afterNextRender(() => {
      if (this.dialog.isConnected && !this.dialog.open) this.dialog.showModal();
    });
  }
  ngOnDestroy(): void {
    if (this.dialog.open) this.dialog.close();
  }
}

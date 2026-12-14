import { AsyncPipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { BaseFormComponent } from './components/shared/base-form/base-form.component';
import { BreadcrumbComponent } from './components/shared/breadcrumb/breadcrumb.component';
import { NavbarComponent } from './components/shared/navbar/navbar.component';
import { BottomNavComponent } from './components/shared/bottom-nav/bottom-nav.component';
import { NotificationCenterComponent } from './components/shared/notification-center/notification-center.component';
import { FormService } from './services/form.service';
import { PageMetadataService } from './services/page-metadata.service';
import { CommunityService } from './services/community.service';
import { RecipeRatingPromptComponent } from './components/recipe-rating-prompt/recipe-rating-prompt.component';
import { LoginDialogComponent } from './components/login-dialog/login-dialog.component';
import { LoginDialogService } from './services/login-dialog.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [AsyncPipe, RouterOutlet, BaseFormComponent, NavbarComponent, BottomNavComponent, BreadcrumbComponent, NotificationCenterComponent, RecipeRatingPromptComponent, LoginDialogComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly forms = inject(FormService);
  readonly community = inject(CommunityService);
  readonly login = inject(LoginDialogService);

  constructor() { inject(PageMetadataService); }
}


import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../../services/auth.service';
import { CommunityService } from '../../../services/community.service';
import { IconComponent } from '../icon/icon.component';

@Component({
  selector: 'app-user-session',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, IconComponent],
  templateUrl: './user-session.component.html',
  styleUrl: './user-session.component.css',
})
export class UserSessionComponent {
  readonly auth = inject(AuthService);
  readonly community = inject(CommunityService);
}

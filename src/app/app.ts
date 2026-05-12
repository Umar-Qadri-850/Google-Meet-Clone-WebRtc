import { Component } from '@angular/core';
import { Webrtc } from '../webrtc/webrtc';


@Component({
  selector: 'app-root',
  standalone: true,
  imports: [Webrtc],
  template: '<app-webrtc></app-webrtc>'
})
export class App {}

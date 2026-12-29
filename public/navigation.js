// Coordinates stay in the Blender plan: metres, Z up, north along +Y.
export const W = 30.6, H = 15.26;
export const rad = Math.PI / 180;
// The fixed desk rows pinch down to 14 cm. Keep more space for swinging handles.
export const radius = .05;
export const doorClearance = .17;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ease = t => .5 - .5 * Math.cos(Math.PI * t);
export const entrance = [12.7517,3.4046,1.54,150.18,-6.7];

// Name, label centre, eye pose clear of the door swing, optional geometry packet.
export const places = [
  ['Reception',10.5,5.54,entrance],
  ['Corridor',19.6,3.45,[15.48,3.43,1.54,12,-5]],
  ['Room 1',10.87,11.8,[13.92,8.8,1.54,133,-7],'room1'],
  ['Room 2',17.7,12.14,[19.05,9.51,1.54,121,-9],'room2'],
  ['Room 3',22.64,12.63,[24.5,11.41,1.54,144,-9],'room3'],
  ['Room 4',27.95,12.18,[26.21,9.72,1.54,67,-7],'room4'],
  ['Room 5',22.02,6.7,[21.16,5.28,1.54,71,-9]],
  ['Room 6',17.72,6.7,[16.21,5.27,1.54,46,-8]],
  ['Tutor room',3.3,12.32,[3.9,9.83,1.54,104,-9],'tutors'],
  ['Staff room',28.04,5.92,[27.55,4.1,1.54,66,-9]],
  ['Office',1.48,3.1,[1.15,4.15,1.54,-78,-10]],
  ['Existing office',1.53,7.0,[.95,8.05,1.54,-59,-10]],
  ['Printing',5.13,1.3,[4.1,1.25,1.54,3,-8],'core'],
  ['Storage',28.52,1.2,[27.78,1.45,1.54,-8,-8],'core'],
  ['West facilities',17.31,1.25,[16.97,1.63,1.54,-41,-14],'core'],
  ['East facilities',20.73,1.25,[20.70,1.21,1.54,140,-13],'core'],
];

export function locationName(x, y) {
  if (y < 2.503) {
    if (x < 3.09) return 'Office';
    if (x < 7) return 'Printing';
    if (x < 16.33) return 'Service core';
    if (x < 18.765) return 'West facilities';
    if (x <= 21.751) return x > 18.445 && x < 20.021 && y > 1.884 ? 'Corridor' : 'East facilities';
    if (x <= 26.305) return 'Plant room';
    return 'Storage';
  }
  if (y < 2.59) {
    if (x < 3.09) return 'Office';
    if (x < 7) return 'Printing';
    if (x >= 16.33 && x < 18.765) return 'West facilities';
    if (x >= 18.765 && x <= 21.751) return x > 18.445 && x < 20.021 ? 'Corridor' : 'East facilities';
    if (x > 21.751 && x <= 26.305) return 'Plant room';
  }
  if (x < 6.54 && y > 8.775) return 'Tutor room';
  if (x < 3.09) return y < 5.25 ? 'Office' : 'Existing office';
  if (x < 15.12) return x >= 6.54 && y > 8.10 ? 'Room 1' : 'Reception';
  if (x > 25.18 && y > 8.91) return 'Room 4';
  if (x > 25.57) return 'Staff room';
  if (x < 20.26 && y > 8.96) return 'Room 2';
  if (y > 10.255) return 'Room 3';
  if (x < 23.89 && y > 4.4 && y < 8.96) return x < 20.26 ? 'Room 6' : 'Room 5';
  return 'Corridor';
}

export class Door {
  constructor(spec) {
    Object.assign(this, spec);
    this.inset = spec.inset ?? 0;
    this.time = this.goal = +spec.opened;
    this.updateLeaf();
  }
  updateLeaf() {
    this.amount = ease(this.time);
    this.turn = this.swing * rad * this.amount;
    const c = Math.cos(this.angle + this.turn), s = Math.sin(this.angle + this.turn);
    this.dx = this.length * c;
    this.dy = this.length * s;
    this.startX = this.hinge[0] + this.inset * s;
    this.startY = this.hinge[1] - this.inset * c;
    this.x = this.startX + this.dx * .5;
    this.y = this.startY + this.dy * .5;
  }
  toggle() {
    this.goal = 1 - this.goal;
  }
  gap(x, y) {
    x -= this.startX;
    y -= this.startY;
    const t = clamp((x * this.dx + y * this.dy) / (this.length ** 2), 0, 1);
    return Math.hypot(x - t * this.dx, y - t * this.dy) - .023;
  }
  tick(dt, visitor) {
    if (this.time === this.goal) return false;
    const old = this.time;
    this.time = clamp(old + Math.sign(this.goal - old) * dt / .94, 0, 1);
    this.updateLeaf();
    if (this.gap(visitor.x, visitor.y) < doorClearance) {
      this.time = old;
      this.updateLeaf();
      this.toggle();
      visitor.blocked = true;
      visitor.blockedBy = this;
    }
    return true;
  }
}

export class ApplianceDoor {
  constructor(spec) {
    Object.assign(this, spec);
    this.id = spec.id ?? 'fridge';
    this.kind = spec.kind ?? 'fridge';
    this.name = spec.name ?? 'fridge';
    this.mesh = spec.mesh ?? 'Fridge | Door';
    this.inset = spec.inset ?? 0;
    this.swing = clamp(spec.swing ?? -98, -105, 105);
    this.isAppliance = true;
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    const outSign = this.swing * this.length > 0 ? 1 : -1;
    this.outX = -s * outSign;
    this.outY = c * outSign;
    this.interiorMin = spec.interiorMin ?? [25.64, 4.65, 0.08];
    this.interiorMax = spec.interiorMax ?? [26.32, 5.22, 1.44];
    this.lightPos = spec.lightPos ?? [25.98, 4.934, 1.36];
    this.lightColor = spec.lightColor ?? [1.0, 0.96, 0.90];
    this.time = this.goal = +Boolean(spec.opened);
    this.updateLeaf();
  }
  updateLeaf() {
    this.amount = ease(this.time);
    this.turn = this.swing * rad * this.amount;
    this.light = clamp(this.amount * 2.2, 0, 1);
    const c = Math.cos(this.angle + this.turn), s = Math.sin(this.angle + this.turn);
    this.dx = this.length * c;
    this.dy = this.length * s;
    this.startX = this.hinge[0] + this.inset * s;
    this.startY = this.hinge[1] - this.inset * c;
    this.x = this.startX + this.dx * .5;
    this.y = this.startY + this.dy * .5;
  }
  toggle() {
    this.goal = this.goal > .5 ? 0 : 1;
  }
  gap(x, y) {
    x -= this.startX;
    y -= this.startY;
    const t = clamp((x * this.dx + y * this.dy) / (this.length ** 2), 0, 1);
    return Math.hypot(x - t * this.dx, y - t * this.dy) - .028;
  }
  obstructed(visitor) {
    if (this.amount <= .14) return false;
    for (const t of [.55, .78, 1.0]) {
      const px = this.startX + t * this.dx, py = this.startY + t * this.dy;
      if (visitor.clearance(px, py) < .015) return true;
    }
    return false;
  }
  tick(dt, visitor) {
    if (this.time === this.goal) return false;
    const old = this.time;
    const opening = this.goal > old;
    this.time = clamp(old + Math.sign(this.goal - old) * dt / .68, 0, 1);
    this.updateLeaf();
    if (this.gap(visitor.x, visitor.y) < doorClearance) {
      this.time = old;
      this.updateLeaf();
      this.toggle();
      visitor.blocked = true;
      visitor.blockedBy = this;
    } else if (opening && this.obstructed(visitor)) {
      this.time = old;
      this.goal = old;
      this.updateLeaf();
    }
    return true;
  }
}

// Each leg is [seconds, east, north, yaw, pitch]. The view turns independently
// from the travel direction, so the glass stays in sight along the corridor.
const legs = [
  [2.55,12.7517,3.4046,16,-5],
  [1.66,14.74,3.62,12,-5],
  [5.05,21.77,3.62,6,-4],
  [2.15,24.54,3.62,42,-3],
  [.94,24.54,3.62,89,-4],
  [4.48,24.54,9.51,72,-6],
  [1.1,24.54,9.51,0,-10],
  [1.22,24.54,9.51,0,-8,'Room 4'],
  [1.44,26.21,9.62,53,-7],
  [1.28,26.21,9.72,67,-7],
];

export class GuidedWalk {
  constructor(visitor) {
    this.visitor = visitor;
    this.paused = false;
    this.leg = this.elapsed = 0;
    visitor.place(entrance);
    visitor.doors.find(d => d.name==='Room 4').goal = 0;
  }
  advance(dt) {
    if (this.paused) return true;
    const v = this.visitor;
    const [duration,x,y,yaw,pitch,door] = legs[this.leg];
    if (!this.elapsed) {
      this.from = {x:v.x,y:v.y,yaw:v.yaw,pitch:v.pitch};
      if (door) v.doors.find(d => d.name === door).goal = 1;
    }
    this.elapsed += dt;
    const t = Math.min(1,this.elapsed/duration), f = this.from;
    v.yaw = f.yaw + (yaw*rad-f.yaw)*ease(t);
    v.pitch = f.pitch + (pitch*rad-f.pitch)*ease(t);
    const dx = f.x+(x-f.x)*t-v.x, dy = f.y+(y-f.y)*t-v.y;
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    v.walk(dx*c+dy*s,dx*s-dy*c);
    if (t===1) {
      if (Math.hypot(x-v.x,y-v.y)>.05) {
        v.blocked = true;
        return false;
      }
      this.leg++;
      this.elapsed = 0;
    }
    return this.leg < legs.length;
  }
}

export class Visitor {
  constructor(geometry, field) {
    this.field = field;
    this.doors = geometry.doors.map(spec => new Door(spec));
    this.appliances = (geometry.appliances ?? []).map(spec => new ApplianceDoor(spec));
    this.x = this.y = this.yaw = this.pitch = this.roll = 0;
    this.z = 1.54;
    this.blocked = false;
    this.blockedBy = null;
  }
  clearance(x, y) {
    if (x <= 0 || y <= 0 || x >= W || y >= H) return 0;
    const a = Math.floor(x * 100), b = Math.floor(y * 100);
    const u = x * 100 - a, v = y * 100 - b, k = b * 3061 + a, f = this.field;
    return .01 * ((1-v) * ((1-u)*f[k] + u*f[k+1]) +
                      v * ((1-u)*f[k+3061] + u*f[k+3062]));
  }
  canStand(x, y) {
    return this.clearance(x, y) >= radius &&
           this.doors.every(d => d.gap(x,y) >= doorClearance) &&
           this.appliances.every(a => a.gap(x,y) >= doorClearance);
  }
  place([x, y, z, yaw, pitch, roll = 0]) {
    if (!this.canStand(x,y)) {
      // A leaf can now occupy an otherwise valid starting position.
      let found = false;
      for (let r = .04; r <= .55 && !found; r += .04) {
        for (let i = 0; i < 32; ++i) {
          const angle = i * Math.PI / 16;
          const px = x + r*Math.cos(angle), py = y + r*Math.sin(angle);
          if (!this.canStand(px,py) || !this.sightline(x,y,px,py)) continue;
          x = px; y = py; found = true;
          break;
        }
      }
      if (!found) return false;
    }
    Object.assign(this, {x, y, z, yaw: yaw*rad, pitch: pitch*rad, roll: roll*rad});
    return true;
  }
  walk(forward, right) {
    const steps = Math.ceil(Math.hypot(forward,right) / .035);
    if (!steps) return;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const dx = (forward*c + right*s) / steps, dy = (forward*s - right*c) / steps;
    for (let i = 0; i < steps; i++) {
      const x = this.x + dx, y = this.y + dy;
      if (this.canStand(x,y)) { this.x = x; this.y = y; }
      else if (dx && this.canStand(x,this.y)) this.x = x;
      else if (dy && this.canStand(this.x,y)) this.y = y;
    }
  }
  sightline(x, y, tx, ty) {
    const dist = Math.hypot(tx-x,ty-y);
    for (let d = .025; d < dist-.04; d += .022) {
      if (this.clearance(x+(tx-x)*d/dist, y+(ty-y)*d/dist) < .018) return false;
    }
    return true;
  }
  reachable(door) {
    const reach = door.isAppliance ? 1.85 : 1.68;
    const tx = door.isAppliance ? door.x + (1 - door.amount) * .045 * door.outX : door.x;
    const ty = door.isAppliance ? door.y + (1 - door.amount) * .045 * door.outY : door.y;
    if (door.gap(this.x,this.y)>=reach || !this.sightline(this.x,this.y,tx,ty)) return false;
    // The static field omits moving panels. Don't operate a cubicle or appliance
    // through a shut entrance or through another stall door.
    const x=tx-this.x, y=ty-this.y;
    return !this.doors.some(other => {
      if (other===door) return false;
      const det = x*other.dy-y*other.dx;
      if (Math.abs(det)<1e-8) return false;
      const u=other.startX-this.x, v=other.startY-this.y;
      const t=(u*other.dy-v*other.dx)/det, s=(u*y-v*x)/det;
      return t>0 && t<1 && s>=0 && s<=1;
    });
  }
  focus() {
    let best = null, score = Infinity;
    for (const d of [...this.doors, ...this.appliances]) {
      const x = d.x-this.x, y = d.y-this.y, dist = Math.hypot(x,y);
      const facing = (x*Math.cos(this.yaw) + y*Math.sin(this.yaw)) / Math.max(dist, 1e-6);
      const rank = dist + (1-facing)*2;
      if (facing > .66 && rank < score && this.reachable(d)) {
        best = d; score = rank;
      }
    }
    return best;
  }
}

// A low-resolution, world-space weight field keeps a changing doorway local.
// Blend the nearest two influences only at their common boundary, not across rooms.
export class PortalWeights {
  constructor(doors) {
    this.width = 256;
    this.height = 128;
    this.data = new Uint8Array(this.width*this.height*2);
    this.ids = new Uint8Array(this.data.length);
    this.gain = new Float32Array(this.ids.length);
    const centers = doors.map(d => [
      d.hinge[0] + .5 * d.length * Math.cos(d.angle) + d.inset * Math.sin(d.angle),
      d.hinge[1] + .5 * d.length * Math.sin(d.angle) - d.inset * Math.cos(d.angle),
    ]);
    for (let i = 0; i < this.width*this.height; i++) {
      const x = W * ((i%this.width) + .5)/this.width;
      const y = H * (Math.floor(i/this.width)+.5)/this.height;
      let d1 = Infinity, d2 = Infinity, a = 0, b = 0;
      for (let j = 0; j < centers.length; ++j) {
        const dx = x - centers[j][0], dy = y - centers[j][1];
        const d = Math.sqrt(dx*dx + dy*dy);
        if (d < d1) { d2 = d1; b = a; d1 = d; a = j; }
        else if (d < d2) { d2 = d; b = j; }
      }
      const weight = clamp(.5 + (d2-d1)*1.4,0,1);
      const gain = 255 * ease(clamp((3.7-d1)/1.95,0,1));
      this.ids[2*i] = a; this.ids[2*i+1] = b;
      this.gain[2*i] = gain * weight;
      this.gain[2*i+1] = gain * (1-weight);
    }
    this.update(doors);
  }
  update(doors) {
    // R: closed -> open light bake. G: as-photographed -> reversed probes.
    for (let j = 0; j < this.data.length; j+=2) {
      const a = doors[this.ids[j]], b = doors[this.ids[j+1]];
      this.data[j] = Math.round(a.amount*this.gain[j]+b.amount*this.gain[j+1]);
      this.data[j+1] = Math.round(Math.abs(a.opened-a.amount)*this.gain[j]+
                                  Math.abs(b.opened-b.amount)*this.gain[j+1]);
    }
  }
}

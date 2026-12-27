import { describe, expect, it } from 'vitest';
import { faceCamera } from '../../src/ui/media.ts';

const named = (...labels: string[]) => labels.map((label) => ({ label }));
/** What a Windows 11 laptop lists once a phone has been linked to it. */
const LAPTOP = named('Windows Virtual Camera Device', 'Integrated IR Camera', 'Integrated Camera (04f2:b6d0)', 'OBS Virtual Camera');

describe('the camera of a video call', () => {
  it('leaves a phone link, an app’s made-up picture and the infrared camera for the real one', () => {
    for (const inUse of ['Windows Virtual Camera Device', 'OBS Virtual Camera', 'Integrated IR Camera', 'Asha’s iPhone Camera']) expect(faceCamera(LAPTOP, inUse)?.label).toBe('Integrated Camera (04f2:b6d0)');
  });
  it('keeps what the browser chose when that shows a face, or when there is nothing better', () => {
    for (const inUse of ['Integrated Camera (04f2:b6d0)', 'Logitech BRIO', 'camera2 1, facing front', 'FaceTime HD Camera', '']) expect(faceCamera(LAPTOP, inUse)).toBeNull();
    expect(faceCamera(named('Windows Virtual Camera Device'), 'Windows Virtual Camera Device')).toBeNull();
    // Before the browser has permission, it lists cameras without a name.
    expect(faceCamera(named('', ''), 'OBS Virtual Camera')).toBeNull();
  });
});

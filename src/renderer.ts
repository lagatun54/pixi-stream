// The renderer and parallel texture loads must agree before app.init finishes.
export const forceCanvas = new URLSearchParams(location.search).get('renderer') === 'canvas';

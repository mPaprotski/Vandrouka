// Local 24-unit pictograms. Each category has a light and a dark map colour.
export const poiIcons = {
  medical: ['#c84550', '#d55260', 'M10 5H14V10H19V14H14V19H10V14H5V10H10Z'],
  education: ['#75618c', '#9076ad', 'M4 10L12 6L20 10L12 14Z M7 12V16Q12 19 17 16V12 M20 10V15'],
  food: ['#c25d24', '#d87532', 'M6 8H16V13Q16 17 12 17H10Q6 17 6 13Z M16 9H18Q21 12 16 13 M6 19H17 M9 5V6 M13 5V6'],
  finance: ['#318464', '#429675', 'M5 10L12 5L19 10Z M7 12V16 M12 12V16 M17 12V16 M5 18H19'],
  auto: ['#4c708f', '#527fa7', 'M6 18V6H14V18 M5 18H15 M7 11H13 M14 12Q17 12 17 15T19 15V9L17 7'],
  hotel: ['#85609d', '#a16bb4', 'M5 7V18 M5 15H19V18 M6 12H19V15 M12 12V9H17Q19 9 19 12 M8 10H9'],
  sport: ['#618531', '#789c3e', 'M4 12H20 M6 9V15 M8 7V17 M16 7V17 M18 9V15'],
  culture: ['#ae5080', '#c46897', 'M5 7H19V12Q19 18 12 19Q5 18 5 12Z M8 11H10 M14 11H16 M10 15Q12 17 14 15'],
  shop: ['#3675aa', '#4689bf', 'M6 10H18L19 18H5Z M9 11V8A3 3 0 0 1 15 8V11'],
  service: ['#507c80', '#639497', 'M5 9H19V18H5Z M9 9V6H15V9 M5 12Q12 15 19 12 M12 13V15'],
};

// Register inside the WebView, without loading a remote sprite or an icon font.
export function poiIconScript(dark: boolean) {
  return `
    const icons = ${JSON.stringify(poiIcons)};
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 48;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const [key, icon] of Object.entries(icons)) {
      if (map.hasImage(key)) continue;
      ctx.clearRect(0, 0, 24, 24);
      ctx.beginPath();
      ctx.arc(12, 12, 11.5, 0, Math.PI * 2);
      ctx.fillStyle = icon[${dark ? 1 : 0}];
      ctx.fill();
      ctx.strokeStyle = '#fffaf0';
      ctx.lineWidth = 1.65;
      ctx.stroke(new Path2D(icon[2]));
      map.addImage(key, ctx.getImageData(0, 0, 48, 48), {pixelRatio: 2});
    }`;
}

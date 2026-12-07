import { tabletopMask } from '../tabletopMask';
import { tierAt, type AmbientLight, type Viewer, type Lit } from '../visibilityRule';
import { isPointVisible } from '../raycasting';

const rect = (left:number, top:number, right:number, bottom:number) => ({points:[
  { x:left,y:top },{ x:right,y:top },{ x:right,y:bottom },{ x:left,y:bottom },
]});
const viewer:Viewer = { cx:1.5,cy:3.5,sight:rect(0,0,9,7),selfPx:0.5,darkvisionPx:0 };
const lantern:Lit = {cx:3.5,cy:3.5,brightPx:1.2,dimPx:2.1,reach:rect(0,0,5,7)};
const regions = [
  { ...rect(1,1,8,6), daylight:false },
  { ...rect(5,2,7,5), daylight:true },
];
const raster = { width:12,height:7,mapWidth:12,mapHeight:7 };

it('resolves nested daylight after walls and adds a wall-clipped lantern in indoor darkness', () => {
  const ambient:AmbientLight = { daylight:true,regions };
  const light = (x:number,y:number) => tierAt({x,y},[viewer],[lantern],ambient,isPointVisible);
  expect(light(0.5,0.5)).toBe('bright');
  expect(light(7.5,3.5)).toBe('dark');
  expect(light(5.5,3.5)).toBe('bright');
  expect(light(3.5,3.5)).toBe('bright');
  expect(light(3.5,1.5)).toBe('dim');
  expect(light(10.5,3.5)).toBe('dark');
  expect(tierAt({x:5.5,y:3.5},[viewer],[],{daylight:true,regions:[...regions].reverse()},isPointVisible)).toBe('dark');
  expect(tierAt({x:3.5,y:3.5},[viewer],[],ambient,isPointVisible)).toBe('dark');
});

it('renders the same tiers at every pixel center and leaves concealed fog transparent', () => {
  const levels = { dark:0,dim:1,bright:2 };
  const fog = { fogCols:12,fogRows:7,cellPx:1,revealed:Array<boolean>(84).fill(true) };
  fog.revealed[1]=false;
  for (const ambient of [true,false,{daylight:true,regions},{daylight:false,regions:[...regions].reverse()}]) {
    const result=tabletopMask(raster,[viewer],[lantern],ambient,true,true,fog);
    for (let i=0;i<result.length;i++) {
      const tier=tierAt({x:i%12+0.5,y:Math.floor(i/12)+0.5},[viewer],[lantern],ambient,isPointVisible);
      expect(result[i]).toBe(fog.revealed[i] ? levels[tier] : 0);
    }
  }
});

it('includes exact circular sight and lamp boundaries while an opaque wall still clips them', () => {
  const raster = { width: 8, height: 8, mapWidth: 8, mapHeight: 8 };
  const room = rect(0, 0, 8, 8);
  const ambient = { daylight: true, regions: [{ ...room, daylight: false }] };
  const viewer = { cx: 3.5, cy: 3.5, sight: room, selfPx: 0.5, darkvisionPx: 2 };
  const lamp = { cx: 3.5, cy: 3.5, brightPx: 1, dimPx: 2, reach: room };
  const scenarios = [
    { viewer, lights: [] },
    { viewer: { ...viewer, darkvisionPx: 0 }, lights: [lamp] },
    { viewer: { ...viewer, sight: rect(0, 0, 5.5, 8) }, lights: [lamp] },
  ];
  const levels = { dark: 0, dim: 1, bright: 2 };
  for (const { viewer, lights } of scenarios) {
    const pixels = tabletopMask(raster, [viewer], lights, ambient, true, false, null);
    for (let y = 0; y < raster.height; y++) {
      for (let x = 0; x < raster.width; x++) {
        const point = { x: x + 0.5, y: y + 0.5 };
        expect(pixels[y * raster.width + x]).toBe(levels[tierAt(point, [viewer], lights, ambient, isPointVisible)]);
      }
    }
  }
});

import { describe, expect, it } from 'vitest';
import { readProjectOrigin } from './ifcOrigin';

const ifc = (lines: string[]) => new TextEncoder().encode(['ISO-10303-21;', 'DATA;', ...lines, 'ENDSEC;'].join('\n'));

describe('readProjectOrigin', () => {
  it('reads a site far from 0, turned towards north, in metres', () => {
    const origin = readProjectOrigin(
      ifc([
        "#7=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);",
        '#63=IFCCARTESIANPOINT((1234567.891,7654321.123,42.5));',
        '#64=IFCDIRECTION((0.,0.,1.));',
        '#65=IFCDIRECTION((0.8,0.6,0.));',
        '#66=IFCAXIS2PLACEMENT3D(#63,#64,#65);',
        '#67=IFCLOCALPLACEMENT($,#66);',
        "#68=IFCSITE('site',#6,'Site',$,$,#67,$,$,.ELEMENT.,$,$,0.,$,$);",
      ]),
    );
    expect(origin?.location[0]).toBeCloseTo(1234567.891, 3);
    expect(origin?.location[1]).toBeCloseTo(7654321.123, 3);
    expect(origin?.location[2]).toBeCloseTo(42.5, 6);
    expect(origin?.xAxis[0]).toBeCloseTo(0.8, 9);
    expect(origin?.xAxis[1]).toBeCloseTo(0.6, 9);
    expect(origin?.zAxis).toEqual([0, 0, 1]);
  });

  it('converts millimetres and uses the default axes when none are given', () => {
    const origin = readProjectOrigin(
      ifc([
        '#7=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);',
        '#11=IFCCARTESIANPOINT((1000.,2000.,-500.));',
        '#12=IFCAXIS2PLACEMENT3D(#11,$,$);',
        '#13=IFCLOCALPLACEMENT($,#12);',
        "#14=IFCSITE('x',#6,'Site',$,$,#13,$,$,.ELEMENT.,$,$,0.,$,$);",
      ]),
    );
    expect(origin).toEqual({ location: [1, 2, -0.5], xAxis: [1, 0, 0], zAxis: [0, 0, 1] });
  });

  it('uses the length unit the project assigns, such as feet', () => {
    const origin = readProjectOrigin(
      ifc([
        '#7=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);',
        '#8=IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0);',
        '#9=IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.30480000000000002),#7);',
        "#10=IFCCONVERSIONBASEDUNIT(#8,.LENGTHUNIT.,'FOOT',#9);",
        '#11=IFCCARTESIANPOINT((1000.,0.,10.));',
        '#12=IFCAXIS2PLACEMENT3D(#11,$,$);',
        '#13=IFCLOCALPLACEMENT($,#12);',
        "#14=IFCSITE('x',$,'Site',$,$,#13,$,$,.ELEMENT.,$,$,0.,$,$);",
        '#99=IFCUNITASSIGNMENT((#10));',
      ]),
    );
    expect(origin?.location[0]).toBeCloseTo(304.8, 9);
    expect(origin?.location[2]).toBeCloseTo(3.048, 9);
  });

  it('follows a site placed relative to another placement', () => {
    const origin = readProjectOrigin(
      ifc([
        '#7=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);',
        '#1=IFCCARTESIANPOINT((100.,0.,0.));',
        '#2=IFCDIRECTION((0.,1.,0.));',
        '#3=IFCAXIS2PLACEMENT3D(#1,$,#2);',
        '#4=IFCLOCALPLACEMENT($,#3);',
        '#5=IFCCARTESIANPOINT((10.,0.,0.));',
        '#6=IFCAXIS2PLACEMENT3D(#5,$,$);',
        '#8=IFCLOCALPLACEMENT(#4,#6);',
        "#9=IFCSITE('x',$,'Site',$,$,#8,$,$,.ELEMENT.,$,$,0.,$,$);",
      ]),
    );
    // The parent is turned 90°, so the child's 10 m along X becomes 10 m along Y.
    expect(origin?.location[0]).toBeCloseTo(100, 9);
    expect(origin?.location[1]).toBeCloseTo(10, 9);
    expect(origin?.xAxis[1]).toBeCloseTo(1, 9);
  });

  it('returns null without a site', () => {
    expect(readProjectOrigin(ifc(['#1=IFCCARTESIANPOINT((0.,0.,0.));']))).toBeNull();
  });
});

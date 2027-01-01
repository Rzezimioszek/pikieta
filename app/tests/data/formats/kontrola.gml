<?xml version="1.0" encoding="UTF-8"?>
<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ges="geodezyjnaEwidencjaSieciUzbrojeniaTerenu:1.0" xmlns:egb="ewidencjaGruntowIBudynkow:1.0" gml:id="c">
  <gml:featureMember>
    <ges:GES_UrzadzeniaSiecKanalizacyjna gml:id="u1">
      <ges:status>i</ges:status>
      <ges:geometria><gml:Polygon gml:id="g1" srsName="urn:ogc:def:crs:EPSG::2178"><gml:exterior><gml:Ring><gml:curveMember><gml:Curve gml:id="g1c"><gml:segments><gml:CircleByCenterPoint numArc="1"><gml:pos>5789200.00 7501200.00</gml:pos><gml:radius uom="m">1.5</gml:radius></gml:CircleByCenterPoint></gml:segments></gml:Curve></gml:curveMember></gml:Ring></gml:exterior></gml:Polygon></ges:geometria>
      <ges:typUrzadzenia>s</ges:typUrzadzenia>
    </ges:GES_UrzadzeniaSiecKanalizacyjna>
  </gml:featureMember>
  <gml:featureMember>
    <ges:GES_PrzewodKanalizacyjny gml:id="p1">
      <ges:status>i</ges:status>
      <ges:rzednaObiektu xlink:href="r1"/>
      <ges:geometria><gml:Curve gml:id="g2" srsName="urn:ogc:def:crs:EPSG::2178"><gml:segments><gml:LineStringSegment><gml:posList>5789210.00 7501200.00 5789220.00 7501200.00</gml:posList></gml:LineStringSegment><gml:ArcString><gml:pos>5789220.00 7501200.00</gml:pos><gml:pos>5789230.00 7501210.00</gml:pos><gml:pos>5789220.00 7501220.00</gml:pos></gml:ArcString></gml:segments></gml:Curve></ges:geometria>
    </ges:GES_PrzewodKanalizacyjny>
  </gml:featureMember>
  <gml:featureMember><ges:GES_Rzedna gml:id="r1"><ges:geometria><gml:Point gml:id="g3" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5789210.00 7501200.00</gml:pos></gml:Point></ges:geometria><ges:rzedna>100.1</ges:rzedna></ges:GES_Rzedna></gml:featureMember>
  <gml:featureMember><ges:GES_Rzedna gml:id="r2"><ges:geometria><gml:Point gml:id="g4" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5789201.00 7501203.00</gml:pos></gml:Point></ges:geometria><ges:rzednaGory>101.2</ges:rzednaGory></ges:GES_Rzedna></gml:featureMember>
  <gml:featureMember><ot:OT_Rzedna xmlns:ot="bazaDanychObiektowTopograficznych500:1.0" gml:id="t1"><ot:geometria><gml:Point gml:id="g5" srsName="urn:ogc:def:crs:EPSG::2178"><gml:pos>5789201.00 7501203.00</gml:pos></gml:Point></ot:geometria><ot:rzedna>99.5</ot:rzedna></ot:OT_Rzedna></gml:featureMember>
  <gml:featureMember><egb:EGB_Budynek gml:id="b1"><egb:geometria><gml:Polygon gml:id="g6" srsName="urn:ogc:def:crs:EPSG::2178"><gml:exterior><gml:LinearRing><gml:posList>5789200 7501300 5789210 7501300 5789210 7501310 5789200 7501310 5789200 7501300</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></egb:geometria><egb:powZabudowy uom="m2">90</egb:powZabudowy></egb:EGB_Budynek></gml:featureMember>
  <gml:featureMember><egb:EGB_Budynek gml:id="b2"><egb:geometria><gml:Polygon gml:id="g7" srsName="urn:ogc:def:crs:EPSG::2178"><gml:exterior><gml:LinearRing><gml:posList>5789200 7501300 5789210 7501300 5789210 7501310 5789200 7501310 5789200 7501300</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></egb:geometria><egb:powZabudowy uom="m2">99</egb:powZabudowy></egb:EGB_Budynek></gml:featureMember>
</gml:FeatureCollection>

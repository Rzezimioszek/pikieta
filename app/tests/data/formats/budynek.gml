<?xml version="1.0" encoding="UTF-8"?>
<core:CityModel xmlns:core="http://www.opengis.net/citygml/2.0" xmlns:bldg="http://www.opengis.net/citygml/building/2.0"
  xmlns:gml="http://www.opengis.net/gml" xmlns:gen="http://www.opengis.net/citygml/generics/2.0">
 <gml:boundedBy><gml:Envelope srsName="urn:ogc:def:crs,crs:EPSG::2180,crs:PL-KRON86-NH" srsDimension="3"><gml:lowerCorner>637200 486700 100</gml:lowerCorner><gml:upperCorner>637210 486710 105</gml:upperCorner></gml:Envelope></gml:boundedBy>
 <core:cityObjectMember><bldg:Building gml:id="B1">
  <gen:stringAttribute name="rodzaj"><gen:value>mieszkalny</gen:value></gen:stringAttribute>
  <bldg:measuredHeight uom="m">5.0</bldg:measuredHeight>
  <bldg:lod1Solid><gml:Solid><gml:exterior><gml:CompositeSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>
   <gml:posList>637200 486700 100 637200 486708 100 637210 486708 100 637200 486700 100</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod1Solid>
  <bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>
   <gml:posList srsDimension="3">637200 486700 100 637200 486708 100 637210 486708 100 637210 486700 100 637200 486700 100</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy>
  <bldg:boundedBy><bldg:WallSurface><bldg:lod2MultiSurface><gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing>
   <gml:pos>637200 486700 100</gml:pos><gml:pos>637210 486700 100</gml:pos><gml:pos>637210 486700 105</gml:pos><gml:pos>637200 486700 105</gml:pos><gml:pos>637200 486700 100</gml:pos></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface></bldg:lod2MultiSurface></bldg:WallSurface></bldg:boundedBy>
 </bldg:Building></core:cityObjectMember>
</core:CityModel>
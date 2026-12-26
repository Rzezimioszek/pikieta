// Formularze obliczeń: osobny plik, pobierany przy otwarciu pierwszego obliczenia.
import type { Component } from 'svelte'
import type { CalcType } from '../calcs'
import AngleInt from './AngleInt.svelte'
import CombinedInt from './CombinedInt.svelte'
import Construct from './Construct.svelte'
import Area from './Area.svelte'
import Azimuth from './Azimuth.svelte'
import DistInt from './DistInt.svelte'
import FromOffset from './FromOffset.svelte'
import LineInt from './LineInt.svelte'
import Offset from './Offset.svelte'
import Profile from './Profile.svelte'
import Polar from './Polar.svelte'
import Network from './Network.svelte'
import Levelling from './Levelling.svelte'
import Resection from './Resection.svelte'
import Transform from './Transform.svelte'
import AreaAdjust from './AreaAdjust.svelte'
import Division from './Division.svelte'
import Stakeout from './Stakeout.svelte'
import Tachy from './Tachy.svelte'
import Changes from './Changes.svelte'
import Fieldbook from './Fieldbook.svelte'
import Heights from './Heights.svelte'
import Hidden from './Hidden.svelte'
import Repeat from './Repeat.svelte'
import Traverse from './Traverse.svelte'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const VIEWS: Record<CalcType, Component<any>> = {
  azimuth: Azimuth,
  polar: Polar,
  offset: Offset,
  fromOffset: FromOffset,
  distInt: DistInt,
  lineInt: LineInt,
  area: Area,
  traverse: Traverse,
  network: Network,
  levelling: Levelling,
  tachy: Tachy,
  stakeout: Stakeout,
  resection: Resection,
  transform: Transform,
  areaAdjust: AreaAdjust,
  division: Division,
  profile: Profile,
  angleInt: AngleInt,
  combinedInt: CombinedInt,
  construct: Construct,
  heights: Heights,
  repeat: Repeat,
  hidden: Hidden,
  fieldbook: Fieldbook,
  changes: Changes,
}

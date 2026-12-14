import partHydraulicHoseImg from '../assets/images/part_hydraulic_hose_2sn_1797199826154.webp';
import partHeavyClutchKitImg from '../assets/images/part_heavy_clutch_kit_1797199822952.webp';
import partDieselFilterKitImg from '../assets/images/part_diesel_filter_kit_1797199826172.webp';
import partHydraulicGearPumpImg from '../assets/images/part_hydraulic_gear_pump_1797199825873.webp';
import partAirBrakeChamberImg from '../assets/images/part_air_brake_chamber_1797199826959.webp';
import partTurboIntercoolerImg from '../assets/images/part_turbo_intercooler_1797199828546.webp';
import type { QuoteItemType } from '../utils/catalogLogic';
import type { QuoteSegmentId } from './segments';

export type GalleryFilterId = 'all' | QuoteSegmentId;

export interface FeaturedPartGalleryItem {
  id: string;
  title: string;
  segmentId: QuoteSegmentId;
  segmentLabel: string;
  conditionLabel: string;
  applications: string;
  technicalNote: string;
  quoteDescription: string;
  quoteItemType: QuoteItemType;
  image: string;
  imageAlt: string;
}

export const PART_GALLERY_FILTERS: readonly {
  id: GalleryFilterId;
  label: string;
}[] = [
  { id: 'all', label: 'Todas as peças' },
  { id: 'linha-pesada', label: 'Linha Pesada' },
  { id: 'mangueiras-hidraulicas', label: 'Mangueiras' },
  { id: 'agricola-amarela', label: 'Agrícola & Amarela' },
  { id: 'utilitarios-leves-nautica', label: 'Utilitários & Náutica' },
] as const;

export const FEATURED_PARTS_GALLERY: readonly FeaturedPartGalleryItem[] = [
  {
    id: 'mangueira-hidraulica-2sn-4sh',
    title: 'Mangueiras Hidráulicas Prensadas 2SN / 4SH',
    segmentId: 'mangueiras-hidraulicas',
    segmentLabel: 'Mangueiras Hidráulicas',
    conditionLabel: 'Prensagem sob medida',
    applications: 'Escavadeiras, caminhões munck, basculantes, tratores e prensas',
    technicalNote: 'Trama de aço de alta pressão com terminais JIC 37° e engates rápidos sob medida.',
    quoteDescription: 'Prensagem de mangueira hidráulica 2SN/4SH sob medida com terminais',
    quoteItemType: 'service',
    image: partHydraulicHoseImg,
    imageAlt:
      'Mangueiras hidráulicas pretas com trama de aço prensadas sob medida com conexões JIC zincadas e engate rápido de latão sobre bancada industrial.',
  },
  {
    id: 'kit-embreagem-linha-pesada',
    title: 'Kit Embreagem Linha Pesada Diesel',
    segmentId: 'linha-pesada',
    segmentLabel: 'Linha Pesada & Diesel',
    conditionLabel: 'Nova & Seminova',
    applications: 'Mercedes-Benz, Scania, Volvo, Volkswagen Constellation, Iveco e DAF',
    technicalNote: 'Platô reforçado, disco com molas amortecedoras e rolamento com conferência por chassi.',
    quoteDescription: 'Kit embreagem completo (platô, disco e rolamento)',
    quoteItemType: 'part',
    image: partHeavyClutchKitImg,
    imageAlt:
      'Kit completo de embreagem para caminhão diesel com platô, disco reforçado com pastilhas sinterizadas e rolamento sobre bancada metálica.',
  },
  {
    id: 'kit-filtros-revisao-diesel',
    title: 'Kit de Filtros de Revisão Diesel',
    segmentId: 'linha-pesada',
    segmentLabel: 'Linha Pesada & Diesel',
    conditionLabel: 'Pronta cotação',
    applications: 'Caminhões, ônibus, tratores, geradores e motores marítimos',
    technicalNote: 'Filtro de óleo blindado, separador de água com copo transparente e elemento de ar.',
    quoteDescription: 'Kit completo de filtros diesel (óleo, separador de água e ar)',
    quoteItemType: 'part',
    image: partDieselFilterKitImg,
    imageAlt:
      'Conjunto de filtros diesel pesados com filtro de óleo blindado, filtro separador de água com copo transparente e filtro de ar cilíndrico em tela metálica.',
  },
  {
    id: 'bomba-hidraulica-engrenagens',
    title: 'Bomba Hidráulica de Engrenagens',
    segmentId: 'agricola-amarela',
    segmentLabel: 'Agrícola & Linha Amarela',
    conditionLabel: 'Nova & Seminova',
    applications: 'Caterpillar, JCB, Case, New Holland, John Deere, Valtra e Hyundai',
    technicalNote: 'Corpo robusto em ferro fundido/alumínio usinado e eixo estriado conferido pelo código OEM.',
    quoteDescription: 'Bomba hidráulica de engrenagens para máquina agrícola / linha amarela',
    quoteItemType: 'part',
    image: partHydraulicGearPumpImg,
    imageAlt:
      'Bomba hidráulica de engrenagens robusta em ferro fundido e alumínio usinado com flange parafusada e eixo estriado sobre bancada de inspeção.',
  },
  {
    id: 'cuica-valvula-freio-ar',
    title: 'Cuíca e Válvula de Freio a Ar',
    segmentId: 'linha-pesada',
    segmentLabel: 'Linha Pesada & Diesel',
    conditionLabel: 'Nova & Seminova',
    applications: 'Caminhões 3/4, trucados, cavalos mecânicos, carretas e ônibus',
    technicalNote: 'Câmara de freio pneumática com abraçadeira reforçada e válvula relé com conexões em latão.',
    quoteDescription: 'Cuíca / câmara de freio a ar e válvula pneumática',
    quoteItemType: 'part',
    image: partAirBrakeChamberImg,
    imageAlt:
      'Cuíca de freio a ar preta com abraçadeira galvanizada ao lado de válvula pneumática em alumínio com conexões de latão em bancada de auto peças.',
  },
  {
    id: 'turbocompressor-diesel',
    title: 'Conjunto Turbocompressor Diesel',
    segmentId: 'utilitarios-leves-nautica',
    segmentLabel: 'Utilitários, Diesel & Náutica',
    conditionLabel: 'Nova & Seminova',
    applications: 'Pick-ups diesel (Hilux, S10, Ranger, Amarok), vans, caminhões e motores marítimos',
    technicalNote: 'Carcaça fria em alumínio fundido, rotor balanceado e abraçadeira V-band em aço inox.',
    quoteDescription: 'Turbocompressor / turbina diesel completa',
    quoteItemType: 'part',
    image: partTurboIntercoolerImg,
    imageAlt:
      'Turbocompressor diesel novo sobre bancada de aço exibindo carcaça fria de alumínio, rotor compressor usinado, carcaça quente em ferro fundido e abraçadeira V-band.',
  },
] as const;

import scaniaLogo from '../assets/brands/scania.png';
import volvoLogo from '../assets/brands/volvo.png';
import mercedesBenzLogo from '../assets/brands/mercedes-benz.png';
import volkswagenLogo from '../assets/brands/volkswagen.png';
import ivecoLogo from '../assets/brands/iveco.png';
import dafLogo from '../assets/brands/daf.png';
import fordCargoLogo from '../assets/brands/ford-cargo.png';
import caterpillarLogo from '../assets/brands/caterpillar.png';
import jcbLogo from '../assets/brands/jcb.png';
import caseLogo from '../assets/brands/case.png';
import newHollandLogo from '../assets/brands/new-holland.png';
import valtraLogo from '../assets/brands/valtra.png';
import johnDeereLogo from '../assets/brands/john-deere.png';
import cumminsLogo from '../assets/brands/cummins.png';
import mwmLogo from '../assets/brands/mwm.png';
import perkinsLogo from '../assets/brands/perkins.png';
import toyotaLogo from '../assets/brands/toyota.png';
import fiatLogo from '../assets/brands/fiat.png';
import chevroletLogo from '../assets/brands/chevrolet.png';
import fordLogo from '../assets/brands/ford.png';
import hyundaiLogo from '../assets/brands/hyundai.png';
import yanmarLogo from '../assets/brands/yanmar.png';
import volvoPentaLogo from '../assets/brands/volvo-penta.png';
import { QuoteSegmentId } from './segments';

export type BrandCategoryId =
  | 'all'
  | 'pesada_diesel'
  | 'amarela_agricola_motores'
  | 'utilitarios_leve_nautica';

export interface SupportedBrandItem {
  id: string;
  name: string;
  category: Exclude<BrandCategoryId, 'all'>;
  segmentId: QuoteSegmentId;
  summary: string;
  image: string;
  featured?: boolean;
}

export const BRAND_CATEGORY_FILTERS: readonly {
  id: BrandCategoryId;
  label: string;
}[] = [
  { id: 'all', label: 'Todas (23)' },
  { id: 'pesada_diesel', label: 'Linha Pesada & Diesel' },
  { id: 'amarela_agricola_motores', label: 'Amarela, Agrícola & Motores' },
  { id: 'utilitarios_leve_nautica', label: 'Utilitários, Leve & Náutica' },
] as const;

export const SUPPORTED_BRANDS: readonly SupportedBrandItem[] = [
  // Categoria 01: Linha Pesada & Diesel (7)
  {
    id: 'scania',
    name: 'Scania',
    category: 'pesada_diesel',
    segmentId: 'linha-pesada',
    summary: 'Caminhões pesados, ônibus e motores diesel.',
    image: scaniaLogo,
    featured: true,
  },
  {
    id: 'volvo',
    name: 'Volvo',
    category: 'pesada_diesel',
    segmentId: 'linha-pesada',
    summary: 'Caminhões pesados, ônibus e trens de força.',
    image: volvoLogo,
    featured: true,
  },
  {
    id: 'mercedes-benz',
    name: 'Mercedes-Benz',
    category: 'pesada_diesel',
    segmentId: 'linha-pesada',
    summary: 'Caminhões, ônibus e comerciais diesel.',
    image: mercedesBenzLogo,
    featured: true,
  },
  {
    id: 'volkswagen',
    name: 'Volkswagen',
    category: 'pesada_diesel',
    segmentId: 'linha-pesada',
    summary: 'VW Caminhões e Ônibus: linha pesada e entregas.',
    image: volkswagenLogo,
    featured: true,
  },
  {
    id: 'iveco',
    name: 'Iveco',
    category: 'pesada_diesel',
    segmentId: 'linha-pesada',
    summary: 'Veículos comerciais leves, médios e pesados.',
    image: ivecoLogo,
  },
  {
    id: 'daf',
    name: 'DAF',
    category: 'pesada_diesel',
    segmentId: 'linha-pesada',
    summary: 'Caminhões pesados rodoviários e fora de estrada.',
    image: dafLogo,
  },
  {
    id: 'ford-cargo',
    name: 'Ford Cargo',
    category: 'pesada_diesel',
    segmentId: 'linha-pesada',
    summary: 'Linha pesada Ford e caminhões Ford Cargo.',
    image: fordCargoLogo,
  },

  // Categoria 02: Linha Amarela, Agrícola & Motores (9)
  {
    id: 'caterpillar',
    name: 'Caterpillar',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Máquinas pesadas de construção, mineração e motores CAT.',
    image: caterpillarLogo,
    featured: true,
  },
  {
    id: 'jcb',
    name: 'JCB',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Retroescavadeiras, pás carregadeiras e linha amarela.',
    image: jcbLogo,
  },
  {
    id: 'case',
    name: 'Case',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Máquinas agrícolas (Case IH) e construção.',
    image: caseLogo,
  },
  {
    id: 'new-holland',
    name: 'New Holland',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Tratores, colheitadeiras e linha de construção.',
    image: newHollandLogo,
  },
  {
    id: 'valtra',
    name: 'Valtra',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Tratores agrícolas e equipamentos florestais.',
    image: valtraLogo,
  },
  {
    id: 'john-deere',
    name: 'John Deere',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Máquinas agrícolas, florestais e de construção.',
    image: johnDeereLogo,
  },
  {
    id: 'cummins',
    name: 'Cummins',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Motores diesel, geradores e sistemas de filtragem.',
    image: cumminsLogo,
  },
  {
    id: 'mwm',
    name: 'MWM',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Motores diesel para linha pesada e agrícola.',
    image: mwmLogo,
  },
  {
    id: 'perkins',
    name: 'Perkins',
    category: 'amarela_agricola_motores',
    segmentId: 'agricola-amarela',
    summary: 'Motores diesel industriais, geradores e agrícolas.',
    image: perkinsLogo,
  },

  // Categoria 03: Utilitários, Linha Leve & Náutica (7)
  {
    id: 'toyota',
    name: 'Toyota',
    category: 'utilitarios_leve_nautica',
    segmentId: 'utilitarios-leves-nautica',
    summary: 'Veículos leves, picapes diesel (Hilux) e utilitários.',
    image: toyotaLogo,
    featured: true,
  },
  {
    id: 'fiat',
    name: 'Fiat',
    category: 'utilitarios_leve_nautica',
    segmentId: 'utilitarios-leves-nautica',
    summary: 'Linha leve, furgões e utilitários comerciais.',
    image: fiatLogo,
  },
  {
    id: 'chevrolet',
    name: 'Chevrolet',
    category: 'utilitarios_leve_nautica',
    segmentId: 'utilitarios-leves-nautica',
    summary: 'Veículos de passeio, picapes e utilitários.',
    image: chevroletLogo,
  },
  {
    id: 'ford',
    name: 'Ford',
    category: 'utilitarios_leve_nautica',
    segmentId: 'utilitarios-leves-nautica',
    summary: 'Picapes (Ranger), vans (Transit) e linha leve.',
    image: fordLogo,
  },
  {
    id: 'hyundai',
    name: 'Hyundai',
    category: 'utilitarios_leve_nautica',
    segmentId: 'utilitarios-leves-nautica',
    summary: 'Veículos de passeio, SUVs e comerciais leves.',
    image: hyundaiLogo,
  },
  {
    id: 'yanmar',
    name: 'Yanmar',
    category: 'utilitarios_leve_nautica',
    segmentId: 'utilitarios-leves-nautica',
    summary: 'Motores diesel marítimos, agrícolas e miniescavadeiras.',
    image: yanmarLogo,
  },
  {
    id: 'volvo-penta',
    name: 'Volvo Penta',
    category: 'utilitarios_leve_nautica',
    segmentId: 'utilitarios-leves-nautica',
    summary: 'Motores marítimos de trabalho, lazer e industriais.',
    image: volvoPentaLogo,
  },
] as const;

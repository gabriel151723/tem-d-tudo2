import policiaFederalImg from '../assets/clients/policia-federal.jpg';
import forcaAereaImg from '../assets/clients/forca-aerea.jpg';
import marinhaDoBrasilImg from '../assets/clients/marinha-do-brasil.png';
import receitaFederalImg from '../assets/clients/receita-federal.jpg';
import correiosImg from '../assets/clients/correios.jpg';
import embasaImg from '../assets/clients/embasa.png';
import coelbaImg from '../assets/clients/coelba.jpg';
import localizaImg from '../assets/clients/localiza.png';
import prefeituraSalvadorImg from '../assets/clients/prefeitura-salvador.png';
import estadoDaBahiaImg from '../assets/clients/estado-da-bahia.jpg';
import tceBahiaImg from '../assets/clients/tce-bahia.png';
import creaBaImg from '../assets/clients/crea-ba.jpg';

import marinha2DistritoImg from '../assets/clients/marinha-2-distrito-naval.jpg';
import basvImg from '../assets/clients/basv.jpg';
import dtceaSvImg from '../assets/clients/dtcea-sv.png';
import tcmBahiaImg from '../assets/clients/tcm-bahia.png';
import desalImg from '../assets/clients/desal.png';
import sesabBahiaImg from '../assets/clients/sesab-bahia.jpg';
import saebBahiaImg from '../assets/clients/saeb-bahia.png';
import secultBahiaImg from '../assets/clients/secult-bahia.png';
import prefeituraGuanambiImg from '../assets/clients/prefeitura-guanambi.jpg';
import prefeituraMataDeSaoJoaoImg from '../assets/clients/prefeitura-mata-de-sao-joao.png';
import prefeituraAmargosaImg from '../assets/clients/prefeitura-amargosa.png';
import prefeituraAndaraiImg from '../assets/clients/prefeitura-andarai.jpg';
import prefeituraMatinaImg from '../assets/clients/prefeitura-matina.png';
import prefeituraCuracaImg from '../assets/clients/prefeitura-curaca.png';
import convaleImg from '../assets/clients/convale.png';
import grupoGncImg from '../assets/clients/grupo-gnc.jpg';
import lmFrotasImg from '../assets/clients/lm-frotas.png';
import intsImg from '../assets/clients/ints.jpg';
import fabamedImg from '../assets/clients/fabamed.jpg';
import cepredImg from '../assets/clients/cepred.jpg';

export type ClientCategory =
  | 'all'
  | 'federal_forcas'
  | 'estado_prefeituras'
  | 'empresas_saude';

export interface MajorClientRecord {
  id: string;
  name: string;
  category: Exclude<ClientCategory, 'all'>;
  featured: boolean;
  surfaceTone: 'light' | 'dark';
  image: string;
}

export const CLIENT_CATEGORY_FILTERS: ReadonlyArray<{
  id: ClientCategory;
  label: string;
}> = [
  { id: 'all', label: 'Todos' },
  { id: 'federal_forcas', label: 'Federais e Forças' },
  { id: 'estado_prefeituras', label: 'Estado e Prefeituras' },
  { id: 'empresas_saude', label: 'Empresas e Saúde' },
];

export const MAJOR_CLIENTS: readonly MajorClientRecord[] = [
  // 12 Destaques Principais (visíveis por padrão)
  {
    id: 'policia-federal',
    name: 'Polícia Federal',
    category: 'federal_forcas',
    featured: true,
    surfaceTone: 'dark',
    image: policiaFederalImg,
  },
  {
    id: 'forca-aerea',
    name: 'Força Aérea Brasileira',
    category: 'federal_forcas',
    featured: true,
    surfaceTone: 'dark',
    image: forcaAereaImg,
  },
  {
    id: 'marinha-do-brasil',
    name: 'Marinha do Brasil',
    category: 'federal_forcas',
    featured: true,
    surfaceTone: 'light',
    image: marinhaDoBrasilImg,
  },
  {
    id: 'receita-federal',
    name: 'Receita Federal',
    category: 'federal_forcas',
    featured: true,
    surfaceTone: 'dark',
    image: receitaFederalImg,
  },
  {
    id: 'correios',
    name: 'Correios',
    category: 'federal_forcas',
    featured: true,
    surfaceTone: 'light',
    image: correiosImg,
  },
  {
    id: 'embasa',
    name: 'Embasa',
    category: 'empresas_saude',
    featured: true,
    surfaceTone: 'light',
    image: embasaImg,
  },
  {
    id: 'coelba',
    name: 'Coelba · Grupo Neoenergia',
    category: 'empresas_saude',
    featured: true,
    surfaceTone: 'light',
    image: coelbaImg,
  },
  {
    id: 'localiza',
    name: 'Localiza',
    category: 'empresas_saude',
    featured: true,
    surfaceTone: 'light',
    image: localizaImg,
  },
  {
    id: 'prefeitura-salvador',
    name: 'Prefeitura de Salvador',
    category: 'estado_prefeituras',
    featured: true,
    surfaceTone: 'dark',
    image: prefeituraSalvadorImg,
  },
  {
    id: 'estado-da-bahia',
    name: 'Governo do Estado da Bahia',
    category: 'estado_prefeituras',
    featured: true,
    surfaceTone: 'light',
    image: estadoDaBahiaImg,
  },
  {
    id: 'tce-bahia',
    name: 'TCE Bahia',
    category: 'estado_prefeituras',
    featured: true,
    surfaceTone: 'light',
    image: tceBahiaImg,
  },
  {
    id: 'crea-ba',
    name: 'CREA-BA',
    category: 'federal_forcas',
    featured: true,
    surfaceTone: 'light',
    image: creaBaImg,
  },

  // Demais 20 Clientes Oficiais (revelados ao expandir ou filtrar)
  {
    id: 'marinha-2-distrito-naval',
    name: 'Marinha · 2º Distrito Naval',
    category: 'federal_forcas',
    featured: false,
    surfaceTone: 'dark',
    image: marinha2DistritoImg,
  },
  {
    id: 'basv',
    name: 'Base Aérea de Salvador (BASV)',
    category: 'federal_forcas',
    featured: false,
    surfaceTone: 'light',
    image: basvImg,
  },
  {
    id: 'dtcea-sv',
    name: 'DTCEA-SV · Aeronáutica',
    category: 'federal_forcas',
    featured: false,
    surfaceTone: 'light',
    image: dtceaSvImg,
  },
  {
    id: 'tcm-bahia',
    name: 'TCM Bahia',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'dark',
    image: tcmBahiaImg,
  },
  {
    id: 'desal',
    name: 'DESAL · Salvador',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'dark',
    image: desalImg,
  },
  {
    id: 'sesab-bahia',
    name: 'Secretaria da Saúde (BA)',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: sesabBahiaImg,
  },
  {
    id: 'saeb-bahia',
    name: 'Secretaria da Administração (BA)',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: saebBahiaImg,
  },
  {
    id: 'secult-bahia',
    name: 'Secretaria de Cultura (BA)',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: secultBahiaImg,
  },
  {
    id: 'prefeitura-guanambi',
    name: 'Prefeitura de Guanambi/BA',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'dark',
    image: prefeituraGuanambiImg,
  },
  {
    id: 'prefeitura-mata-de-sao-joao',
    name: 'Prefeitura de Mata de São João/BA',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: prefeituraMataDeSaoJoaoImg,
  },
  {
    id: 'prefeitura-amargosa',
    name: 'Prefeitura de Amargosa/BA',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: prefeituraAmargosaImg,
  },
  {
    id: 'prefeitura-andarai',
    name: 'Prefeitura de Andaraí/BA',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: prefeituraAndaraiImg,
  },
  {
    id: 'prefeitura-matina',
    name: 'Prefeitura de Matina/BA',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: prefeituraMatinaImg,
  },
  {
    id: 'prefeitura-curaca',
    name: 'Prefeitura de Curaçá/BA',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: prefeituraCuracaImg,
  },
  {
    id: 'convale',
    name: 'CONVALE',
    category: 'estado_prefeituras',
    featured: false,
    surfaceTone: 'light',
    image: convaleImg,
  },
  {
    id: 'grupo-gnc',
    name: 'Grupo GNC',
    category: 'empresas_saude',
    featured: false,
    surfaceTone: 'light',
    image: grupoGncImg,
  },
  {
    id: 'lm-frotas',
    name: 'LM Frotas',
    category: 'empresas_saude',
    featured: false,
    surfaceTone: 'light',
    image: lmFrotasImg,
  },
  {
    id: 'ints',
    name: 'INTS · Tecnologia e Saúde',
    category: 'empresas_saude',
    featured: false,
    surfaceTone: 'light',
    image: intsImg,
  },
  {
    id: 'fabamed',
    name: 'FABAMED',
    category: 'empresas_saude',
    featured: false,
    surfaceTone: 'light',
    image: fabamedImg,
  },
  {
    id: 'cepred',
    name: 'CEPRED',
    category: 'empresas_saude',
    featured: false,
    surfaceTone: 'light',
    image: cepredImg,
  },
];

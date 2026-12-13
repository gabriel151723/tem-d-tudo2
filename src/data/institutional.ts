export interface PartsOffering {
  id: 'novas' | 'seminovas';
  code: string;
  title: string;
  heroCaption: string;
  institutionalDescription: string;
}

export interface InstitutionalIdentity {
  headline: string;
  portfolioSummary: string;
  partsOfferings: readonly PartsOffering[];
  mission: string;
  vision: string;
  values: readonly string[];
  policyHighlight: string;
}

export const INSTITUTIONAL_IDENTITY: InstitutionalIdentity = {
  headline: 'Tradição, seriedade e transparência em cada fornecimento',
  portfolioSummary:
    'Especializada no comércio de peças novas, seminovas e serviços automotivos para veículos nacionais, diesel, importados, SUVs, pick-ups, vans, ônibus, caminhões, máquinas pesadas, tratores, guindastes, motoniveladoras, rolos compactadores e motores estacionários.',
  partsOfferings: [
    {
      id: 'novas',
      code: '01',
      title: 'Peças Novas',
      heroCaption: 'Originais e 1ª linha com Nota Fiscal e garantia legal',
      institutionalDescription:
        'Fornecimento de componentes originais e de primeira linha para veículos nacionais, diesel, importados, máquinas pesadas e motores estacionários, com Nota Fiscal (NF-e) e garantia legal.',
    },
    {
      id: 'seminovas',
      code: '02',
      title: 'Peças Seminovas',
      heroCaption: 'Inspecionadas tecnicamente para economia e reposição rápida',
      institutionalDescription:
        'Opções seminovas criteriosamente conferidas em procedência e aplicação técnica — solução ágil e econômica para recolocar veículos, frotas e equipamentos em operação sem atrasos.',
    },
  ],
  mission:
    'Comercializar e distribuir produtos automotivos com inovação em serviços, tecnologia e aperfeiçoamento profissional — disponibilizando peças e atendimento de primeira qualidade, preservando a ética, a confiabilidade e a transparência em todas as negociações.',
  vision:
    'Conquistar e manter a liderança no mercado de prestação de serviços e distribuição de peças para veículos automotores, preservando uma política de trabalho sério e honesto, sendo referencial de excelência, comodidade, confiabilidade e segurança para nossos clientes.',
  values: [
    'Ética',
    'Excelência',
    'Comprometimento',
    'Transparência',
    'Responsabilidade Social',
  ],
  policyHighlight:
    'Atendemos todo o território nacional com agilidade, entrega assertiva e foco permanente na satisfação de cada cliente.',
};

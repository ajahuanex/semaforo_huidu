import { buildGetDeviceInfoXml, buildGetIFVersionXml, buildSetLuminanceXml } from './huiduProtocol';

export { buildGetDeviceInfoXml, buildGetIFVersionXml };

export function buildLuminanceTemplate(guid: string, level: number): string {
  return buildSetLuminanceXml(guid, level);
}

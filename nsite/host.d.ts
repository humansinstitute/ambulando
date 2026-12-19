declare const TRACKER_APP: string;
interface Window {
  nostr: {
    getPublicKey(): string | Promise<string>;
    signEvent(event: object): object | Promise<object>;
    nip44: {
      encrypt(peer: string, message: string): string | Promise<string>;
      decrypt(peer: string, message: string): string | Promise<string>;
    };
  };
}

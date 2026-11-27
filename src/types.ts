import type { 
    IceParameters,
    IceCandidate,
    DtlsParameters,
    RtpParameters,
    RtpCapabilities,
    MediaKind,
} from "mediasoup-client/types"

export type PeerInfo = {
    peerId: string;
    name: string;
    publicKey: string;
    micOn: boolean;
    camOn: boolean;
}

export type JoinRoomMessage = {
    type: "join-room";
    roomId: string;
    name: string;
    publicKey: string;
};

export type JoinedRoomMessage = {
    type: "joined-room"
    peerId: string
    peers: PeerInfo[]
}

export type PeerJoined = {
    type: "peer-joined"
    peer: PeerInfo
}

export type MediaStateMessage = {
    type: "media-state"
    micOn: boolean
    camOn: boolean
}

export type PeerMediaState = {
    type: "peer-media-state"
    peerId: string
    micOn: boolean
    camOn: boolean
}

export type CreateTransportMessage = {
    type: "create-transport";
    roomId: string;
    direction: "send" | "receive";
}

export type TransportCreatedMessage = {
    type: "transport-created";
    id: string;
    direction: "send" | "receive";
    iceParameters: IceParameters;
    iceCandidates: IceCandidate[];
    dtlsParameters: DtlsParameters;
    iceServers: any[];
}

export type ConnectTransport = {
    type: "connect-transport";
    transportId: string;
    dtlsParameters: DtlsParameters;
}

export type Produce = {
    type: "produce";
    roomId: string;
    kind: MediaKind;
    rtpParameters: RtpParameters;
}

export type ProduceCreated = {
    type: "produce-created";
    producerId: string;
}

export type NewProducer = {
    type: "new-producer";
    producerId: string;
    peerId: string;
}

export type Consume = {
    type: "consume";
    roomId: string;
    producerId: string;
    rtpCapabilities: RtpCapabilities;
}

export type ConsumerCreated = {
    type: "consumer-created";
    consumerId: string;
    producerId: string;
    kind: MediaKind;
    rtpParameters: RtpParameters;
}

export type PeerLeft = {
    type: "peer-left"
    peerId: string
}

export type RouterRtpCapabilitiesMessage = {
    type: "router-rtp-capabilities";
    rtpCapabilities: RtpCapabilities;
}

export type KeyExchangeMessage = {
    type: "key-exchange";
    targetPeerId: string;
    encryptedRoomKey: string
}

// Chat text is encrypted in the browser with the room key; the server relays it blindly
export type ChatMessage = {
    type: "chat-message";
    ciphertext: string
}

export type ChatReceived = {
    type: "chat-received";
    fromPeerId: string;
    ciphertext: string
}

export type JoinErrorMessage = {
    type: "join-error";
    reason: string
}

export type KeyExchangeReceived = {
    type: "key-exchange-received";
    fromPeerId: string;
    encryptedRoomKey: string
}

// Messages that flow CLIENT → SERVER
export type ClientMessage = 
    | JoinRoomMessage
    | CreateTransportMessage
    | ConnectTransport
    | Produce
    | Consume
    | KeyExchangeMessage
    | ChatMessage
    | MediaStateMessage;

// Messages that flow SERVER → CLIENT  
export type ServerMessage =
    | TransportCreatedMessage
    | ProduceCreated
    | NewProducer
    | ConsumerCreated
    | JoinedRoomMessage
    | PeerJoined
    | PeerLeft
    | PeerMediaState
    | RouterRtpCapabilitiesMessage
    | KeyExchangeReceived
    | ChatReceived
    | JoinErrorMessage;